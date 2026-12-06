ALTER TABLE account ADD COLUMN encrypted_credentials BLOB;

-- Resumable cleanup of plaintext left in SQLite pages and pre-upgrade backups.
CREATE TABLE account_credential_cleanup (id INTEGER PRIMARY KEY CHECK (id = 1));
INSERT INTO account_credential_cleanup (id) VALUES (1);
