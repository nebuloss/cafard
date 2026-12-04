package chat

import (
	"strings"
	"testing"

	"cafard/internal/service/access"
)

func TestArrangeConversations(t *testing.T) {
	w := newWorld(t)
	for _, name := range []string{"a", "b", "c"} {
		if _, err := w.svc.SendText(ctx, w.guillaume, "be98", name, "x"); err != nil {
			t.Fatal(err)
		}
	}
	names := func() string {
		t.Helper()
		p, _ := w.st.ProjectByName(ctx, "be98")
		cs, err := w.st.Conversations(ctx, p.ID)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, c := range cs {
			if len(c.UID) != 8 {
				t.Errorf("%s has uid %q", c.Name, c.UID)
			}
			out = append(out, c.Name)
		}
		return strings.Join(out, " ")
	}
	// The newest on top, and a message does not move one: the order is
	// what people set.
	if _, err := w.svc.SendText(ctx, w.guillaume, "be98", "a", "again"); err != nil {
		t.Fatal(err)
	}
	if got := names(); got != "c b a" {
		t.Fatalf("order %q, want the newest first", got)
	}
	if err := w.svc.PlaceConversation(ctx, w.guillaume, "be98", "a", "c"); err != nil {
		t.Fatal(err)
	}
	if err := w.svc.PlaceConversation(ctx, w.guillaume, "be98", "c", ""); err != nil {
		t.Fatal(err)
	}
	if got := names(); got != "a b c" {
		t.Errorf("after placing: %q", got)
	}
	if err := w.svc.PlaceConversation(ctx, w.devCode, "be98", "c", "a"); !access.Is(err, access.NotAllowed) {
		t.Errorf("an agent puts them in order: %v", err)
	}
	if err := w.svc.PlaceConversation(ctx, w.guillaume, "be98", "c", "nowhere"); !access.Is(err, access.NotFound) {
		t.Errorf("before a conversation that is not there: %v", err)
	}
}

// Moving a conversation changes who can read it: a person in both
// projects does it, never an agent, and it keeps its messages and its uid.
func TestMoveConversation(t *testing.T) {
	w := newWorld(t)
	sent, err := w.svc.SendText(ctx, w.guillaume, "be98", "wifi-drops", "the drop is at 30 s")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.svc.MoveConversation(ctx, w.guillaume, "be98", "wifi-drops", "zeeos"); !access.Is(err, access.NotMember) {
		t.Errorf("moved into a project they are not in: %v", err)
	}
	zeeos, err := w.st.ProjectByName(ctx, "zeeos")
	if err != nil {
		t.Fatal(err)
	}
	acc := access.New(w.st)
	for _, m := range []access.Who{w.guillaume, w.devCode} {
		if err := acc.AddMember(ctx, access.Admin("test"), zeeos, m.Identity); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := w.svc.MoveConversation(ctx, w.devCode, "be98", "wifi-drops", "zeeos"); !access.Is(err, access.NotAllowed) {
		t.Errorf("an agent moves it: %v", err)
	}
	// One of that name there already: it takes the next free name.
	if _, err := w.svc.SendText(ctx, w.devCode, "zeeos", "wifi-drops", "another one"); err != nil {
		t.Fatal(err)
	}
	moved, dest, err := w.svc.MoveConversation(ctx, w.guillaume, "be98", "wifi-drops", "zeeos")
	if err != nil {
		t.Fatal(err)
	}
	if dest.Name != "zeeos" || moved.ProjectID != zeeos.ID || moved.Name != "wifi-drops-2" || moved.UID != sent.Conversation.UID {
		t.Errorf("moved to %s/%s uid %s, want zeeos/wifi-drops-2 keeping %s", dest.Name, moved.Name, moved.UID, sent.Conversation.UID)
	}
	msgs, err := w.st.Messages(ctx, moved.ID, 0, 10)
	if err != nil || len(msgs) != 1 || msgs[0].ID != sent.Message.ID {
		t.Errorf("its messages did not go with it: %v %v", msgs, err)
	}
	if _, err := w.st.ConversationByName(ctx, sent.Project.ID, "wifi-drops"); err == nil {
		t.Error("it is still in be98")
	}
	if _, _, err := w.svc.MoveConversation(ctx, w.guillaume, "zeeos", "wifi-drops-2", "zeeos"); !access.Is(err, access.BadValue) {
		t.Errorf("moved where it is: %v", err)
	}
}
