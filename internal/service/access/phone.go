package access

import (
	"context"
	"errors"
	"time"

	"cafard/internal/store"
)

// SigninLinkLife is how long a "sign in another phone" QR code works: long
// enough to pick up a phone and scan it, short enough that a code left on a
// screen is soon worthless (docs/design.md, "Signing in").
const SigninLinkLife = 2 * time.Minute

// IssueSigninLink makes a code that signs another browser in as who: the QR
// code a phone already signed in shows. People only, for themselves. It asks
// nothing more than the sign-in itself: there is no password to ask for,
// and the code lasts two minutes.
func (s *Service) IssueSigninLink(ctx context.Context, who Who) (string, store.Link, error) {
	if err := active(who.Identity); err != nil {
		return "", store.Link{}, err
	}
	if who.Kind != store.Person {
		return "", store.Link{}, refuse(NotAllowed, "Only people sign in; %s has a token.", who.Name)
	}
	code, err := randomToken()
	if err != nil {
		return "", store.Link{}, err
	}
	l, err := s.st.CreateLink(ctx, store.Link{Kind: store.SigninLink, IdentityID: who.ID, Identity: who.Name, CreatedBy: who.Name,
		ExpiresAt: time.Now().Add(SigninLinkLife)}, hashToken(code), who.audit("showed a code to sign in another phone", who.Name))
	if err != nil {
		return "", store.Link{}, err
	}
	return code, l, nil
}

// RedeemSigninLink signs the browser that opened a sign-in link in to the
// chat app, as the person who made it, and returns its cookie.
func (s *Service) RedeemSigninLink(ctx context.Context, code, from, userAgent string) (store.Identity, string, error) {
	l, id, err := s.LinkFor(ctx, code)
	if err != nil {
		return store.Identity{}, "", err
	}
	if l.Kind != store.SigninLink {
		return store.Identity{}, "", refuse(NotAllowed, "This is not a sign-in code.")
	}
	return s.redeemSignin(ctx, l, id, from, userAgent, "signed in a phone by QR code:")
}

// redeemSignin uses a link that signs a person in, and records the
// browser's sign-in to the chat app.
func (s *Service) redeemSignin(ctx context.Context, l store.Link, id store.Identity, from, userAgent, action string) (store.Identity, string, error) {
	cookie, err := randomToken()
	if err != nil {
		return store.Identity{}, "", err
	}
	if len(userAgent) > 200 {
		userAgent = userAgent[:200]
	}
	_, err = s.st.RedeemSigninLink(ctx, l, store.Signin{Surface: ChatSurface, UserAgent: userAgent, From: from,
		ExpiresAt: time.Now().Add(signinLife[ChatSurface])}, hashToken(cookie),
		store.AuditEntry{Actor: id.Name, Action: action, Target: describeAgent(userAgent), Origin: "join · " + from})
	if errors.Is(err, store.ErrLinkSpent) {
		return store.Identity{}, "", refuse(Spent, "This link was used a moment ago. Ask for a new one.")
	}
	if err != nil {
		return store.Identity{}, "", err
	}
	return id, cookie, nil
}

// Signins lists who's own sign-ins, for their profile.
func (s *Service) Signins(ctx context.Context, who Who) ([]store.Signin, error) {
	if who.Kind != store.Person {
		return nil, refuse(NotAllowed, "Only people sign in; %s has a token.", who.Name)
	}
	return s.st.Signins(ctx, who.ID)
}

// CanDeleteFile is whether who may delete a file: its sender.
// CanChangeMessage says whether who may edit or delete a message: its
// sender, as for a file. Nobody changes another member's words, admins
// included: what was said stays said, and a message that should not stay
// as it is is its sender's to take back.
func (s *Service) CanChangeMessage(ctx context.Context, who Who, authorID int64) error {
	if err := active(who.Identity); err != nil {
		return err
	}
	if who.ID == authorID {
		return nil
	}
	return refuse(NotAllowed, "Only the member who sent a message can change or delete it.")
}

// CanDeleteConversation is whether who may delete a whole conversation: a
// person who started it, or an admin. Unlike a message, a conversation is
// a place more than words: the one who opened it may take it down, as a
// chat app's channel owner can, and an admin may clear one away. Agents and
// devices never delete one: what people read is not a model's to remove.
// Membership of the project is CanPost's, asked first.
func (s *Service) CanDeleteConversation(ctx context.Context, who Who, starterID int64) error {
	if err := active(who.Identity); err != nil {
		return err
	}
	if who.Kind != store.Person {
		return refuse(NotAllowed, "Only people delete conversations. Close it instead, or ask a person.")
	}
	if who.ID == starterID || who.Admin {
		return nil
	}
	return refuse(NotAllowed, "Only the person who started a conversation, or an admin, can delete it. Close it instead.")
}

// CanArrangeConversations is whether who may put p's conversations in
// order: a person in p. The order is everyone's, as a chat app's channels
// are; an agent does not rearrange what people find where.
func (s *Service) CanArrangeConversations(ctx context.Context, who Who, p store.Project) error {
	if err := s.CanPost(ctx, who, p); err != nil {
		return err
	}
	if who.Kind != store.Person {
		return refuse(NotAllowed, "Only people put conversations in order.")
	}
	return nil
}

// CanMoveConversation is whether who may move a conversation from one
// project to another: a person in both. Moving changes who can read it,
// those of from no longer and those of to from then on, so it takes what
// adding a member takes, a person (rule 3), and in both projects: no one
// moves words into a project they cannot read, or out of one they are not in.
func (s *Service) CanMoveConversation(ctx context.Context, who Who, from, to store.Project) error {
	if err := s.CanPost(ctx, who, from); err != nil {
		return err
	}
	if who.Kind != store.Person {
		return refuse(NotAllowed, "Only people move conversations between projects: it changes who can read them.")
	}
	if from.ID == to.ID {
		return refuse(BadValue, "The conversation is already in %s.", to.Name)
	}
	return s.CanPost(ctx, who, to)
}

func (s *Service) CanDeleteFile(ctx context.Context, who Who, authorID int64) error {
	if err := active(who.Identity); err != nil {
		return err
	}
	if who.ID == authorID {
		return nil
	}
	return refuse(NotAllowed, "Only the member who sent a file can delete it.")
}
