-- Forum (December 2026): public topics and replies, private messages, ranking
-- points, reports and moderation. Builds on the member tables in 0003.
--
-- The forum starts switched off; the admin turns it on under Admin → Forum.
-- Posts outlive a deleted account (shown as "Deleted member"); private
-- messages, reactions, points and notifications go with the account.

-- One row per member who has joined the forum (or whom an admin has given a
-- role before they joined). handle stays NULL until the member picks one.
CREATE TABLE IF NOT EXISTS forum_member (
  member_id         TEXT PRIMARY KEY REFERENCES member (id) ON DELETE CASCADE,
  handle            TEXT UNIQUE COLLATE NOCASE,
  bio               TEXT,
  role              TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'moderator', 'admin')),
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'banned')),
  trust_override    INTEGER CHECK (trust_override BETWEEN 0 AND 3),
  leader_confirmed  INTEGER NOT NULL DEFAULT 0,
  verified_title    TEXT,                 -- "Verified professional" badge text, set by an admin
  founding          INTEGER NOT NULL DEFAULT 0,
  dm_policy         TEXT NOT NULL DEFAULT 'anyone' CHECK (dm_policy IN ('anyone', 'none')),
  hide_from_board   INTEGER NOT NULL DEFAULT 0,
  muted_until       INTEGER,              -- epoch seconds: no posting, reacting or messaging until then
  suspended_until   INTEGER,              -- epoch seconds: no forum use at all until then
  points            INTEGER NOT NULL DEFAULT 0,   -- sum of forum_points (voided entries excluded)
  post_count        INTEGER NOT NULL DEFAULT 0,   -- visible posts, recounted after each change
  last_removal_at   INTEGER,
  last_warning_at   INTEGER,
  handle_changed_at INTEGER,
  joined_at         INTEGER,              -- picked a handle and accepted the guidelines
  created_at        INTEGER NOT NULL,
  last_seen_at      INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS forum_member_role_idx ON forum_member (role);
CREATE INDEX IF NOT EXISTS forum_member_status_idx ON forum_member (status);

CREATE TABLE IF NOT EXISTS forum_category (
  id           INTEGER PRIMARY KEY,
  slug         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  grp          TEXT NOT NULL DEFAULT 'Community',   -- heading it is listed under
  position     INTEGER NOT NULL DEFAULT 0,
  program      TEXT,                                -- alert program key, for program categories
  read_access  TEXT NOT NULL DEFAULT 'everyone' CHECK (read_access IN ('everyone', 'members', 'granted', 'staff')),
  post_access  TEXT NOT NULL DEFAULT 'members' CHECK (post_access IN ('members', 'staff')),
  archived     INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
) STRICT;

-- Named members who may read a 'granted' category; expires_at NULL = no end date.
CREATE TABLE IF NOT EXISTS forum_category_access (
  category_id  INTEGER NOT NULL REFERENCES forum_category (id) ON DELETE CASCADE,
  member_id    TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  expires_at   INTEGER,
  granted_by   TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (category_id, member_id)
) STRICT;

CREATE TABLE IF NOT EXISTS forum_topic (
  id              INTEGER PRIMARY KEY,
  category_id     INTEGER NOT NULL REFERENCES forum_category (id),
  author_id       TEXT REFERENCES member (id) ON DELETE SET NULL,
  title           TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden', 'deleted')),
  pinned          INTEGER NOT NULL DEFAULT 0,
  locked          INTEGER NOT NULL DEFAULT 0,
  first_post_id   INTEGER,
  answer_post_id  INTEGER,
  view_count      INTEGER NOT NULL DEFAULT 0,
  last_post_at    INTEGER NOT NULL,
  last_author_id  TEXT REFERENCES member (id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS forum_topic_list_idx ON forum_topic (category_id, status, pinned, last_post_at);
CREATE INDEX IF NOT EXISTS forum_topic_recent_idx ON forum_topic (status, last_post_at);
CREATE INDEX IF NOT EXISTS forum_topic_author_idx ON forum_topic (author_id, created_at);

-- status: visible; flagged = hidden while a moderator reviews reports;
-- hidden = removed by a moderator; deleted = removed by its author.
CREATE TABLE IF NOT EXISTS forum_post (
  id             INTEGER PRIMARY KEY,
  topic_id       INTEGER NOT NULL REFERENCES forum_topic (id) ON DELETE CASCADE,
  author_id      TEXT REFERENCES member (id) ON DELETE SET NULL,
  body           TEXT NOT NULL,
  reply_to_id    INTEGER,
  status         TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'flagged', 'hidden', 'deleted')),
  hidden_reason  TEXT,
  created_at     INTEGER NOT NULL,
  edited_at      INTEGER,
  edit_count     INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX IF NOT EXISTS forum_post_topic_idx ON forum_post (topic_id, id);
CREATE INDEX IF NOT EXISTS forum_post_author_idx ON forum_post (author_id, created_at);

-- Earlier versions of a post, kept when it is edited more than 30 minutes after posting.
CREATE TABLE IF NOT EXISTS forum_post_revision (
  id          INTEGER PRIMARY KEY,
  post_id     INTEGER NOT NULL REFERENCES forum_post (id) ON DELETE CASCADE,
  title       TEXT,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS forum_post_revision_idx ON forum_post_revision (post_id, id);

CREATE TABLE IF NOT EXISTS forum_reaction (
  post_id     INTEGER NOT NULL REFERENCES forum_post (id) ON DELETE CASCADE,
  member_id   TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('helpful', 'insightful')),
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (post_id, member_id, kind)
) STRICT;
CREATE INDEX IF NOT EXISTS forum_reaction_member_idx ON forum_reaction (member_id, created_at);

-- Ranking points ledger. kind: reaction | answer | replied | removed | adjust.
-- Points from a post are voided while a moderator has it hidden.
CREATE TABLE IF NOT EXISTS forum_points (
  id           INTEGER PRIMARY KEY,
  member_id    TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  amount       INTEGER NOT NULL,
  kind         TEXT NOT NULL,
  post_id      INTEGER REFERENCES forum_post (id) ON DELETE SET NULL,
  topic_id     INTEGER,
  category_id  INTEGER,
  giver_id     TEXT REFERENCES member (id) ON DELETE SET NULL,
  ref          TEXT,
  note         TEXT,
  voided       INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS forum_points_member_idx ON forum_points (member_id, kind, created_at);
CREATE INDEX IF NOT EXISTS forum_points_time_idx ON forum_points (created_at);
CREATE INDEX IF NOT EXISTS forum_points_post_idx ON forum_points (post_id);

CREATE TABLE IF NOT EXISTS forum_follow (
  member_id   TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  topic_id    INTEGER NOT NULL REFERENCES forum_topic (id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (member_id, topic_id)
) STRICT;
CREATE INDEX IF NOT EXISTS forum_follow_topic_idx ON forum_follow (topic_id);

-- In-site notifications. kind: reply | mention | answer | moderation | appeal | approved | role
CREATE TABLE IF NOT EXISTS forum_notification (
  id          INTEGER PRIMARY KEY,
  member_id   TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  actor_id    TEXT REFERENCES member (id) ON DELETE SET NULL,
  topic_id    INTEGER REFERENCES forum_topic (id) ON DELETE CASCADE,
  post_id     INTEGER,
  text        TEXT,
  action_id   INTEGER,                  -- moderation log entry the member may appeal
  count       INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL,
  read_at     INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS forum_notification_member_idx ON forum_notification (member_id, read_at, id);
-- Replies to one topic collect into a single unread notification.
CREATE UNIQUE INDEX IF NOT EXISTS forum_notification_reply_idx
  ON forum_notification (member_id, kind, topic_id) WHERE read_at IS NULL AND kind = 'reply';

-- Private one-to-one conversations. a_id < b_id. A conversation started by
-- a non-staff member waits as a request until the other member accepts or replies.
CREATE TABLE IF NOT EXISTS forum_conversation (
  id               INTEGER PRIMARY KEY,
  a_id             TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  b_id             TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  started_by       TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'request' CHECK (status IN ('request', 'active', 'declined')),
  created_at       INTEGER NOT NULL,
  last_message_at  INTEGER NOT NULL,
  last_sender_id   TEXT,
  a_read_at        INTEGER NOT NULL DEFAULT 0,
  b_read_at        INTEGER NOT NULL DEFAULT 0,
  a_archived       INTEGER NOT NULL DEFAULT 0,
  b_archived       INTEGER NOT NULL DEFAULT 0,
  CHECK (a_id < b_id),
  UNIQUE (a_id, b_id)
) STRICT;
CREATE INDEX IF NOT EXISTS forum_conversation_a_idx ON forum_conversation (a_id, last_message_at);
CREATE INDEX IF NOT EXISTS forum_conversation_b_idx ON forum_conversation (b_id, last_message_at);

CREATE TABLE IF NOT EXISTS forum_message (
  id               INTEGER PRIMARY KEY,
  conversation_id  INTEGER NOT NULL REFERENCES forum_conversation (id) ON DELETE CASCADE,
  sender_id        TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  body             TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  created_at       INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS forum_message_conversation_idx ON forum_message (conversation_id, id);
CREATE INDEX IF NOT EXISTS forum_message_sender_idx ON forum_message (sender_id, created_at);

CREATE TABLE IF NOT EXISTS forum_block (
  blocker_id  TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  blocked_id  TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
) STRICT;

-- Reports from members (reporter NULL = automatic word filter).
-- target_type: post | message | member. weight: trust level counts extra.
CREATE TABLE IF NOT EXISTS forum_report (
  id                INTEGER PRIMARY KEY,
  reporter_id       TEXT REFERENCES member (id) ON DELETE SET NULL,
  target_type       TEXT NOT NULL CHECK (target_type IN ('post', 'message', 'member')),
  target_id         TEXT NOT NULL,
  target_member_id  TEXT REFERENCES member (id) ON DELETE SET NULL,
  reason            TEXT NOT NULL,
  note              TEXT,
  weight            INTEGER NOT NULL DEFAULT 1,
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'actioned', 'dismissed')),
  resolution        TEXT,
  resolved_by       TEXT,
  resolved_at       INTEGER,
  created_at        INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS forum_report_status_idx ON forum_report (status, created_at);
CREATE INDEX IF NOT EXISTS forum_report_target_idx ON forum_report (target_type, target_id, status);

-- Every staff action. actor: 'admin' (the admin console) or the staff member's id.
CREATE TABLE IF NOT EXISTS forum_mod_log (
  id           INTEGER PRIMARY KEY,
  actor        TEXT NOT NULL,
  actor_name   TEXT NOT NULL,
  action       TEXT NOT NULL,
  target_type  TEXT,
  target_id    TEXT,
  member_id    TEXT REFERENCES member (id) ON DELETE SET NULL,
  reason       TEXT,
  detail       TEXT,
  created_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS forum_mod_log_time_idx ON forum_mod_log (created_at);
CREATE INDEX IF NOT EXISTS forum_mod_log_member_idx ON forum_mod_log (member_id, created_at);

-- One appeal per staff action; a different staff member decides it.
CREATE TABLE IF NOT EXISTS forum_appeal (
  id             INTEGER PRIMARY KEY,
  action_id      INTEGER NOT NULL UNIQUE REFERENCES forum_mod_log (id) ON DELETE CASCADE,
  member_id      TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  note           TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'overturned')),
  decided_by     TEXT,
  decision_note  TEXT,
  decided_at     INTEGER,
  created_at     INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS forum_appeal_status_idx ON forum_appeal (status, created_at);

-- Starting categories: one per alert program, plus practice and community rooms.
-- The admin can rename, reorder, archive or add categories later.
INSERT OR IGNORE INTO forum_category (slug, name, description, grp, position, program, read_access, post_access, created_at) VALUES
  ('announcements', 'Announcements', 'News about the forum and sanctionnews.com from the team.', 'Community', 10, NULL, 'everyone', 'staff', unixepoch()),
  ('general', 'General discussion', 'Sanctions news and anything that does not fit a program below.', 'Community', 20, NULL, 'everyone', 'members', unixepoch()),
  ('iran', 'Iran', 'Iran-related sanctions, IRGC designations and licences.', 'Sanctions programs', 110, 'iran', 'everyone', 'members', unixepoch()),
  ('russia', 'Russia, Ukraine & Belarus', 'Russia-related sanctions, price caps, Belarus and Crimea.', 'Sanctions programs', 120, 'russia', 'everyone', 'members', unixepoch()),
  ('china', 'China & Hong Kong', 'Hong Kong-related sanctions and Chinese military companies.', 'Sanctions programs', 130, 'china', 'everyone', 'members', unixepoch()),
  ('north-korea', 'North Korea', 'DPRK sanctions and enforcement.', 'Sanctions programs', 140, 'north-korea', 'everyone', 'members', unixepoch()),
  ('venezuela', 'Venezuela', 'Venezuela-related sanctions and PdVSA licences.', 'Sanctions programs', 150, 'venezuela', 'everyone', 'members', unixepoch()),
  ('cuba', 'Cuba', 'Cuba designations and the Cuban Assets Control Regulations.', 'Sanctions programs', 160, 'cuba', 'everyone', 'members', unixepoch()),
  ('syria', 'Syria', 'Syria sanctions, relief and PAARSS.', 'Sanctions programs', 170, 'syria', 'everyone', 'members', unixepoch()),
  ('terrorism', 'Counter terrorism', 'SDGT and FTO designations, Hizballah, Hamas and the Houthis.', 'Sanctions programs', 180, 'terrorism', 'everyone', 'members', unixepoch()),
  ('narcotics', 'Narcotics & criminal organizations', 'Counter narcotics, cartels and transnational criminal organizations.', 'Sanctions programs', 190, 'narcotics', 'everyone', 'members', unixepoch()),
  ('cyber', 'Cyber', 'Cyber-related designations, ransomware and virtual currency.', 'Sanctions programs', 200, 'cyber', 'everyone', 'members', unixepoch()),
  ('magnitsky', 'Human rights & corruption', 'Global Magnitsky and other human rights and corruption programs.', 'Sanctions programs', 210, 'magnitsky', 'everyone', 'members', unixepoch()),
  ('proliferation', 'Non-proliferation', 'WMD and ballistic missile programs.', 'Sanctions programs', 220, 'proliferation', 'everyone', 'members', unixepoch()),
  ('other-programs', 'Other programs', 'DRC, Sudan, Libya, Burma, ICC and other named programs.', 'Sanctions programs', 230, 'other-programs', 'everyone', 'members', unixepoch()),
  ('enforcement', 'Enforcement & penalties', 'OFAC, FinCEN, OFSI and other enforcement actions and what they teach.', 'Practice', 310, NULL, 'everyone', 'members', unixepoch()),
  ('export-controls', 'Export controls', 'BIS Entity List, EAR and other export control rules.', 'Practice', 320, NULL, 'everyone', 'members', unixepoch()),
  ('compliance', 'Compliance practice', 'Screening, licensing, reporting and day-to-day compliance questions.', 'Practice', 330, NULL, 'everyone', 'members', unixepoch()),
  ('feedback', 'Site feedback', 'Suggestions and problems with sanctionnews.com and the forum.', 'Site', 410, NULL, 'everyone', 'members', unixepoch()),
  ('staff-room', 'Staff room', 'Private room for moderators and admins.', 'Site', 420, NULL, 'staff', 'members', unixepoch());
