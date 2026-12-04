package store

import (
	"database/sql"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
)

// Migration 010 numbers a database's conversations in the order the list
// had, by latest activity, and gives each a uid: on a database with data,
// since a fresh one has nothing for the backfill to read.
func TestMigration010KeepsTheOrder(t *testing.T) {
	db, err := sql.Open("sqlite", dsn(filepath.Join(t.TempDir(), "cafard.db")))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.ExecContext(ctx, `CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	steps, err := migrationSteps()
	if err != nil {
		t.Fatal(err)
	}
	apply := func(upTo int) {
		t.Helper()
		for _, st := range steps {
			if st.version > upTo {
				continue
			}
			var done int
			db.QueryRowContext(ctx, `SELECT COUNT(*) FROM schema_migrations WHERE version = ?`, st.version).Scan(&done)
			if done > 0 {
				continue
			}
			body, err := fs.ReadFile(migrationFS, "migrations/"+st.name)
			if err != nil {
				t.Fatal(err)
			}
			if err := applyStep(ctx, db, st, string(body)); err != nil {
				t.Fatal(err)
			}
		}
	}
	apply(9)
	// be98: quiet (created last, no message), busy (a message at 50), old
	// (a message at 10); zeeos: one, numbered on its own.
	for _, q := range []string{
		`INSERT INTO identities (id, name, kind, created_at) VALUES (1, 'guillaume', 'person', 0)`,
		`INSERT INTO projects (id, name, retention_days, quota_bytes, created_at) VALUES (1, 'be98', 30, 1000, 0), (2, 'zeeos', 30, 1000, 0)`,
		`INSERT INTO conversations (id, project_id, name, title, created_at) VALUES
			(1, 1, 'old', 'old', 1), (2, 1, 'busy', 'busy', 2), (3, 1, 'quiet', 'quiet', 30), (4, 2, 'solo', 'solo', 5)`,
		`INSERT INTO messages (conversation_id, author_id, text, created_at) VALUES (1, 1, 'a', 10), (2, 1, 'b', 50)`,
	} {
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	apply(10)
	rows, err := db.QueryContext(ctx, `SELECT project_id, name, position, uid FROM conversations ORDER BY project_id, position`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []string
	uids := map[string]bool{}
	for rows.Next() {
		var project, position int
		var name, uid string
		if err := rows.Scan(&project, &name, &position, &uid); err != nil {
			t.Fatal(err)
		}
		if len(uid) != 8 || uids[uid] {
			t.Errorf("%s has uid %q", name, uid)
		}
		uids[uid] = true
		got = append(got, name+":"+string(rune('0'+position)))
	}
	if s := strings.Join(got, " "); s != "busy:0 quiet:1 old:2 solo:0" {
		t.Errorf("order after the migration: %s", s)
	}
}
