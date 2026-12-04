-- A conversation's uid is the chat's link to it (/c/3f9a0c1e): random, so it
-- says nothing, and fixed, so a link survives the conversation moving to
-- another project, which changes its address.
ALTER TABLE conversations ADD COLUMN uid TEXT;
UPDATE conversations SET uid = lower(hex(randomblob(4)));
CREATE UNIQUE INDEX conversations_uid ON conversations (uid);

-- Its place in its project's list, the same for every member, set by
-- dragging; smallest first. It starts as the order the list had, by latest
-- activity.
ALTER TABLE conversations ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
UPDATE conversations SET position = (
  SELECT COUNT(*) FROM conversations o
  WHERE o.project_id = conversations.project_id
    AND (COALESCE((SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id = o.id), o.created_at),  o.id)
      > (COALESCE((SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id = conversations.id), conversations.created_at), conversations.id)
);
