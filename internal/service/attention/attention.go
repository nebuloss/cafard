// Package attention decides what a member is shown, and tells what is
// addressed to them apart from what is merely unread (docs/design.md,
// "Attention"; rule 2 in CLAUDE.md). It is the only package that decides
// this; the MCP tools and the chat's list show what it returns and choose
// nothing themselves.
//
// Access says what a member may read; attention says what it should. Every
// conversation of the project with something new is in the inbox, and each
// says why:
//
//   - mentioned: a message it has not been shown @mentions it, by a person,
//     an agent or a device ("build failed @dev-code" calls it the way a
//     person would);
//   - following: it has posted there, and something new has arrived;
//   - unread: the rest, new in the project but addressed to nobody in
//     particular.
//
// The first two are addressed to it: they wake an agent's Wait and are the
// badge in a person's list. Unread wakes nobody: an agent sees it when it
// looks at its inbox, a person as a conversation in bold.
//
// A closed conversation leaves everyone's attention. What has been shown is
// the member's read position, the one the chat shows as "Read by dev-code":
// reading a conversation is what takes it off the inbox.
//
// Per-session attention, claims and follows of their own, comes with claims
// (design, "Sessions"); until then an agent's sessions share its read
// positions, as they share its access.
//
// An entry is a line, not the messages: why it is there, how much is new,
// and what reading it would cost a context, so the agent can choose.
package attention

import (
	"context"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"cafard/internal/live"
	"cafard/internal/service/access"
	"cafard/internal/store"
)

type Service struct {
	st  *store.Store
	acc *access.Service
	// hub is where Wait hears that a project changed; nil hears nothing,
	// and a wait then lasts its whole timeout.
	hub *live.Hub
}

func New(st *store.Store, acc *access.Service, hub *live.Hub) *Service {
	return &Service{st: st, acc: acc, hub: hub}
}

// Reason is why a conversation is in the inbox.
type Reason string

const (
	Mentioned Reason = "mentioned"
	Following Reason = "following"
	// Unread is what is new and addressed to nobody in particular.
	Unread Reason = "unread"
)

// Addressed says whether an entry calls its member: a mention, or a
// conversation it follows. Only these wake a Wait.
func (e Entry) Addressed() bool { return e.Reason != Unread }

// rank orders the inbox: what calls the member before the rest.
func rank(r Reason) int {
	switch r {
	case Mentioned:
		return 0
	case Following:
		return 1
	}
	return 2
}

// Entry is one conversation waiting for the agent.
type Entry struct {
	Conversation store.Conversation
	Reason       Reason
	// By is who mentioned the agent last, for Mentioned; who wrote last,
	// for Following.
	By     store.Unseen
	New    int
	Files  int
	Images int
	// Tokens is about what reading the new messages costs, images fitted
	// (internal/imagefit) included; logs are read by page and not counted.
	Tokens int
	// Latest is the newest unseen message's id: Wait tells by it what
	// arrived during a call.
	Latest int64
}

const (
	// scan is how many unseen messages are looked at, newest first: an
	// agent away for a long time still gets its mentions, and the count of
	// the rest says "200+".
	scan = 2000
	// imageTokens is a fitted photo's cost: (1568 × 1176) / 750 (imagefit).
	imageTokens = 2500
	// perMessage is what the wrapping of one message costs beside its text.
	perMessage = 30
)

// Inbox is what is new for who in p: mentions first, then what it follows,
// then the rest unread, each the most recent first.
func (s *Service) Inbox(ctx context.Context, who access.Who, p store.Project) ([]Entry, error) {
	if err := s.acc.CanRead(ctx, who, p); err != nil {
		return nil, err
	}
	unseen, err := s.st.Unseen(ctx, who.ID, p.ID, scan)
	if err != nil || len(unseen) == 0 {
		return nil, err
	}
	posted, err := s.st.PostedIn(ctx, who.ID, p.ID)
	if err != nil {
		return nil, err
	}
	mention := Mention(who.Name)
	byConv := map[int64]*Entry{}
	var order []int64
	for _, u := range unseen {
		e := byConv[u.ConversationID]
		if e == nil {
			e = &Entry{}
			byConv[u.ConversationID] = e
			order = append(order, u.ConversationID)
		}
		e.New++
		e.Latest = max(e.Latest, u.ID)
		e.Files += u.Files - u.Images
		e.Images += u.Images
		e.Tokens += perMessage + utf8.RuneCountInString(u.Text)/4 + u.Images*imageTokens
		if mention.MatchString(u.Text) {
			e.Reason, e.By = Mentioned, u
		} else if e.Reason != Mentioned {
			e.By = u
		}
	}
	convs, err := s.st.ConversationsByID(ctx, p.ID)
	if err != nil {
		return nil, err
	}
	var out []Entry
	for _, id := range order {
		e := byConv[id]
		if e.Reason == "" {
			e.Reason = Unread
			if posted[id] {
				e.Reason = Following
			}
		}
		c, ok := convs[id]
		if !ok || c.ClosedAt != nil {
			continue
		}
		e.Conversation = c
		out = append(out, *e)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if ri, rj := rank(out[i].Reason), rank(out[j].Reason); ri != rj {
			return ri < rj
		}
		// Two messages in the same millisecond: the later id is the newer.
		if !out[i].By.CreatedAt.Equal(out[j].By.CreatedAt) {
			return out[i].By.CreatedAt.After(out[j].By.CreatedAt)
		}
		return out[i].By.ID > out[j].By.ID
	})
	return out, nil
}

// Mentions counts, by conversation, the messages who has not read that
// @mention them: the badge in a person's list, apart from the rest of what
// is unread there.
func (s *Service) Mentions(ctx context.Context, who access.Who, p store.Project) (map[int64]int, error) {
	if err := s.acc.CanRead(ctx, who, p); err != nil {
		return nil, err
	}
	unseen, err := s.st.Unseen(ctx, who.ID, p.ID, scan)
	if err != nil {
		return nil, err
	}
	mention := Mention(who.Name)
	out := map[int64]int{}
	for _, u := range unseen {
		if mention.MatchString(u.Text) {
			out[u.ConversationID]++
		}
	}
	return out, nil
}

// Mention matches @name as a word: @dev-code in "ping @dev-code," and not in
// "@dev-code-2" or "me@dev-code.lan".
func Mention(name string) *regexp.Regexp {
	return regexp.MustCompile(`(?i)(?:^|[^\w@.-])@` + regexp.QuoteMeta(name) + `(?:$|[^\w@.-]|\.(?:$|\s))`)
}

// Quote is the start of a message's text for an inbox line: one line, at
// most n runes.
func Quote(text string, n int) string {
	text = strings.Join(strings.Fields(text), " ")
	if utf8.RuneCountInString(text) <= n {
		return text
	}
	r := []rune(text)
	return strings.TrimSpace(string(r[:n])) + "…"
}

// Since is how long ago t was, roughly, for a line a model reads.
func Since(now, t time.Time) string {
	d := now.Sub(t)
	switch {
	case d < time.Minute:
		return "just now"
	case d < time.Hour:
		return strconv.Itoa(int(d/time.Minute)) + " min ago"
	case d < 48*time.Hour:
		return strconv.Itoa(int(d/time.Hour)) + " h ago"
	}
	return strconv.Itoa(int(d/(24*time.Hour))) + " days ago"
}
