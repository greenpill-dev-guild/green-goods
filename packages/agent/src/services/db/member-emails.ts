import type { Database } from "bun:sqlite";
import type { Address, MemberEmailRole } from "@green-goods/shared/public-contracts";
import type { EncryptedRecordCipher } from "../record-encryption";

/**
 * Emails stewards gave for the people they added to a garden by email.
 *
 * `member_emails` keeps one encrypted email per account (the lower-cased Kernel address).
 * `member_email_gardens` links that account to each garden a steward added it to; the email is
 * readable only through a link. `member_email_notices` records which roles in a garden the person
 * was already told about. `givenByPerson` leaves room for an email the person gives themselves,
 * which no garden link would own; nothing sets it yet.
 */
export function initMemberEmailSchema(db: Database): void {
  db.run(`CREATE TABLE IF NOT EXISTS member_emails (
    address TEXT PRIMARY KEY,
    ciphertext TEXT NOT NULL,
    nonce TEXT NOT NULL,
    givenByPerson INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS member_email_gardens (
    address TEXT NOT NULL,
    chainId INTEGER NOT NULL,
    garden TEXT NOT NULL,
    addedBy TEXT NOT NULL,
    addedAt TEXT NOT NULL,
    PRIMARY KEY (address, chainId, garden)
  )`);
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_member_email_gardens_garden ON member_email_gardens(chainId, garden, address)"
  );
  db.run(`CREATE TABLE IF NOT EXISTS member_email_notices (
    address TEXT NOT NULL,
    chainId INTEGER NOT NULL,
    garden TEXT NOT NULL,
    role TEXT NOT NULL,
    sentAt TEXT NOT NULL,
    PRIMARY KEY (address, chainId, garden, role)
  )`);
}

export type MemberEmailLink = { address: Address; garden: Address; addedAt: string };

/** A garden's linked account, with its email; `email` is null when it no longer decrypts. */
export type LinkedMemberEmail = { address: Address; addedAt: string; email: string | null };

const key = (address: string) => address.toLowerCase() as Address;
const placeholders = (count: number) => Array.from({ length: count }, () => "?").join(",");

export function createMemberEmailStore(db: Database, cipher: EncryptedRecordCipher) {
  initMemberEmailSchema(db);

  const inTransaction = <T>(work: () => T): T => {
    db.run("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.run("COMMIT");
      return result;
    } catch (error) {
      db.run("ROLLBACK");
      throw error;
    }
  };

  const decrypt = (row: { ciphertext: string; nonce: string }): string | null => {
    try {
      return cipher.decrypt(row);
    } catch {
      // A row written under a retired key reads as no email; the caller counts these.
      return null;
    }
  };

  return {
    /**
     * Keep `email` for the account, replacing any email it had, and link the account to the
     * garden. Adding the account to a garden again restarts the link's grace period.
     */
    saveEmailLink(input: {
      address: Address;
      email: string;
      chainId: number;
      garden: Address;
      addedBy: Address;
      now: string;
    }): void {
      const address = key(input.address);
      const encrypted = cipher.encrypt(input.email);
      inTransaction(() => {
        db.query(
          `INSERT INTO member_emails (address, ciphertext, nonce, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(address) DO UPDATE SET
             ciphertext = excluded.ciphertext, nonce = excluded.nonce, updatedAt = excluded.updatedAt`
        ).run(address, encrypted.ciphertext, encrypted.nonce, input.now, input.now);
        db.query(
          `INSERT INTO member_email_gardens (address, chainId, garden, addedBy, addedAt)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(address, chainId, garden) DO UPDATE SET
             addedBy = excluded.addedBy, addedAt = excluded.addedAt`
        ).run(address, input.chainId, key(input.garden), key(input.addedBy), input.now);
      });
    },

    /** The accounts among `addresses` linked to the garden, each with its email. */
    linkedEmails(chainId: number, garden: Address, addresses: readonly Address[]) {
      if (addresses.length === 0) return [] as LinkedMemberEmail[];
      const rows = db
        .query(
          `SELECT g.address AS address, g.addedAt AS addedAt, e.ciphertext AS ciphertext, e.nonce AS nonce
           FROM member_email_gardens g JOIN member_emails e ON e.address = g.address
           WHERE g.chainId = ? AND g.garden = ? AND g.address IN (${placeholders(addresses.length)})
           ORDER BY g.address`
        )
        .all(chainId, key(garden), ...addresses.map(key)) as Array<{
        address: Address;
        addedAt: string;
        ciphertext: string;
        nonce: string;
      }>;
      return rows.map(
        (row): LinkedMemberEmail => ({
          address: row.address,
          addedAt: row.addedAt,
          email: decrypt(row),
        })
      );
    },

    /**
     * Record that the person was told about `role` in the garden. False when they already were,
     * so two notices racing each other send one email.
     */
    claimNotice(input: {
      address: Address;
      chainId: number;
      garden: Address;
      role: MemberEmailRole;
      now: string;
    }): boolean {
      const result = db
        .query(
          "INSERT OR IGNORE INTO member_email_notices (address, chainId, garden, role, sentAt) VALUES (?, ?, ?, ?, ?)"
        )
        .run(key(input.address), input.chainId, key(input.garden), input.role, input.now);
      return result.changes === 1;
    },

    /** Undo a claim whose email did not go out, so the next notice can send it. */
    releaseNotice(input: {
      address: Address;
      chainId: number;
      garden: Address;
      role: MemberEmailRole;
    }): void {
      db.query(
        "DELETE FROM member_email_notices WHERE address = ? AND chainId = ? AND garden = ? AND role = ?"
      ).run(key(input.address), input.chainId, key(input.garden), input.role);
    },

    /**
     * Drop the garden's links for `addresses` that were made at or before `addedBefore`, with
     * their notices, then every email left without a link that the person did not give.
     */
    dropLinks(
      chainId: number,
      garden: Address,
      addresses: readonly Address[],
      addedBefore: string
    ): { links: number; emails: number } {
      if (addresses.length === 0) return { links: 0, emails: 0 };
      const keys = addresses.map(key);
      return inTransaction(() => {
        const links = db
          .query(
            `DELETE FROM member_email_gardens
             WHERE chainId = ? AND garden = ? AND addedAt <= ? AND address IN (${placeholders(keys.length)})`
          )
          .run(chainId, key(garden), addedBefore, ...keys).changes;
        db.query(
          `DELETE FROM member_email_notices
           WHERE chainId = ? AND garden = ? AND address IN (${placeholders(keys.length)})
             AND NOT EXISTS (SELECT 1 FROM member_email_gardens g WHERE g.address = member_email_notices.address
               AND g.chainId = member_email_notices.chainId AND g.garden = member_email_notices.garden)`
        ).run(chainId, key(garden), ...keys);
        const emails = db
          .query(
            `DELETE FROM member_emails
             WHERE givenByPerson = 0 AND address IN (${placeholders(keys.length)})
               AND NOT EXISTS (SELECT 1 FROM member_email_gardens g WHERE g.address = member_emails.address)`
          )
          .run(...keys).changes;
        return { links, emails };
      });
    },

    /** Links made at or before `addedBefore`, in (garden, address) order after `after`. */
    linksAddedBefore(
      chainId: number,
      addedBefore: string,
      limit: number,
      after?: { garden: Address; address: Address }
    ): MemberEmailLink[] {
      return db
        .query(
          `SELECT address, garden, addedAt FROM member_email_gardens
           WHERE chainId = ? AND addedAt <= ? AND (garden > ? OR (garden = ? AND address > ?))
           ORDER BY garden, address LIMIT ?`
        )
        .all(
          chainId,
          addedBefore,
          after ? key(after.garden) : "",
          after ? key(after.garden) : "",
          after ? key(after.address) : "",
          limit
        ) as MemberEmailLink[];
    },
  };
}

export type MemberEmailStore = ReturnType<typeof createMemberEmailStore>;
