import type { DatabaseSync, SQLInputValue } from "node:sqlite";

export type CitationCheck = "supported" | "weak" | "unretrieved";
export type SourceKind = "official" | "community" | "other";
export type Source = { title: string; url: string; check?: CitationCheck; kind?: SourceKind };

export type Turn = {
  id: string;
  userId: string;
  conversationId: string;
  ts: number;
  question: string;
  answer: string;
  searches: string[];
  sources: Source[];
};

export type Doc = { id: string; name: string; text: string; pages: number; bytes: number; ts: number };

export type Confidence = "high" | "medium" | "low";
export type Verdict = "unchanged" | "changed" | "unverifiable";
export type ClaimStatus = "unverified" | Verdict;

export type ClaimCheck = {
  id: string;
  claimId: string;
  turnId: string;
  ts: number;
  verdict: Verdict;
  now: string;
  evidenceUrl: string | null;
};

export type Claim = {
  id: string;
  turnId: string;
  text: string;
  sourceUrl: string | null;
  confidence: Confidence;
  status: ClaimStatus;
  asOf: number;
  checks: ClaimCheck[];
};

export type NewClaim = { text: string; sourceUrl: string | null; confidence: Confidence };
export type ConversationSummary = { id: string; title: string; ts: number; turns: number };
export type LedgerEntry = Claim & { question: string; conversationId: string };
export type TraceSummary = { id: string; ts: number; ms: number; model: string; question: string };

type Row = Record<string, unknown>;

const parseList = <T>(raw: unknown): T[] => {
  try {
    const value = JSON.parse(String(raw));
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
};

const toTurn = (r: Row): Turn => ({
  id: String(r.id),
  userId: String(r.user_id),
  conversationId: String(r.conversation_id),
  ts: Number(r.ts),
  question: String(r.question),
  answer: String(r.answer),
  searches: parseList<string>(r.searches),
  sources: parseList<Source>(r.sources),
});

const toCheck = (r: Row): ClaimCheck => ({
  id: String(r.id),
  claimId: String(r.claim_id),
  turnId: String(r.turn_id),
  ts: Number(r.ts),
  verdict: r.verdict as Verdict,
  now: String(r.now_text),
  evidenceUrl: r.evidence_url === null ? null : String(r.evidence_url),
});

const toClaim = (r: Row, checks: ClaimCheck[]): Claim => ({
  id: String(r.id),
  turnId: String(r.turn_id),
  text: String(r.text),
  sourceUrl: r.source_url === null ? null : String(r.source_url),
  confidence: r.confidence as Confidence,
  status: r.status as ClaimStatus,
  asOf: Number(r.as_of),
  checks,
});

export function createStore(db: DatabaseSync) {
  const all = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params) as Row[];
  const run = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params);

  const transaction = <T>(fn: () => T): T => {
    db.exec("BEGIN");
    try {
      const out = fn();
      db.exec("COMMIT");
      return out;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };

  const checksByClaim = (claimIds: string[]): Map<string, ClaimCheck[]> => {
    const map = new Map<string, ClaimCheck[]>();
    if (!claimIds.length) return map;
    const marks = claimIds.map(() => "?").join(",");
    for (const row of all(`SELECT * FROM claim_checks WHERE claim_id IN (${marks}) ORDER BY ts, rowid`, ...claimIds)) {
      const check = toCheck(row);
      const list = map.get(check.claimId) ?? [];
      list.push(check);
      map.set(check.claimId, list);
    }
    return map;
  };

  const hydrateClaims = (rows: Row[]): Claim[] => {
    const checks = checksByClaim(rows.map((r) => String(r.id)));
    return rows.map((r) => toClaim(r, checks.get(String(r.id)) ?? []));
  };

  const insertClaim = (userId: string, claim: Claim): boolean =>
    Number(
      run(
        "INSERT OR IGNORE INTO claims (id, turn_id, user_id, text, source_url, confidence, status, as_of) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        claim.id,
        claim.turnId,
        userId,
        claim.text,
        claim.sourceUrl,
        claim.confidence,
        claim.status,
        claim.asOf,
      ).changes,
    ) > 0;

  const insertCheck = (userId: string, check: ClaimCheck): boolean =>
    Number(
      run(
        "INSERT OR IGNORE INTO claim_checks (id, claim_id, user_id, turn_id, ts, verdict, now_text, evidence_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        check.id,
        check.claimId,
        userId,
        check.turnId,
        check.ts,
        check.verdict,
        check.now,
        check.evidenceUrl,
      ).changes,
    ) > 0;

  return {
    addTurn(turn: Turn): boolean {
      return transaction(() => {
        const res = run(
          "INSERT OR IGNORE INTO turns (id, user_id, conversation_id, ts, question, answer, searches, sources) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          turn.id,
          turn.userId,
          turn.conversationId,
          turn.ts,
          turn.question,
          turn.answer,
          JSON.stringify(turn.searches),
          JSON.stringify(turn.sources),
        );
        if (Number(res.changes) === 0) return false;
        run(
          "INSERT INTO turns_fts (turn_id, user_id, body) VALUES (?, ?, ?)",
          turn.id,
          turn.userId,
          `${turn.question}\n${turn.answer}\n${turn.searches.join(" ")}`,
        );
        return true;
      });
    },

    addClaims(turn: Turn, claims: NewClaim[], newId: () => string): Claim[] {
      return transaction(() =>
        claims.map((c) => {
          const claim: Claim = { id: newId(), turnId: turn.id, text: c.text, sourceUrl: c.sourceUrl, confidence: c.confidence, status: "unverified", asOf: turn.ts, checks: [] };
          insertClaim(turn.userId, claim);
          return claim;
        }),
      );
    },

    importClaim(userId: string, claim: Claim): boolean {
      return transaction(() => {
        const added = insertClaim(userId, { ...claim, checks: [] });
        for (const check of claim.checks) insertCheck(userId, check);
        return added;
      });
    },

    recordChecks(userId: string, checks: ClaimCheck[]): void {
      transaction(() => {
        for (const check of checks) {
          if (insertCheck(userId, check)) run("UPDATE claims SET status = ? WHERE id = ? AND user_id = ?", check.verdict, check.claimId, userId);
        }
      });
    },

    claimsFor(turnIds: string[]): Claim[] {
      if (!turnIds.length) return [];
      const marks = turnIds.map(() => "?").join(",");
      return hydrateClaims(all(`SELECT * FROM claims WHERE turn_id IN (${marks}) ORDER BY rowid`, ...turnIds));
    },

    ledger(userId: string): LedgerEntry[] {
      const rows = all(
        `SELECT claims.*, turns.question AS question, turns.conversation_id AS conversation_id
         FROM claims JOIN turns ON turns.id = claims.turn_id
         WHERE claims.user_id = ? ORDER BY claims.as_of DESC, claims.rowid LIMIT 500`,
        userId,
      );
      const claims = hydrateClaims(rows);
      return claims.map((c, i) => ({ ...c, question: String(rows[i]?.question ?? ""), conversationId: String(rows[i]?.conversation_id ?? "") }));
    },

    deleteClaim(userId: string, claimId: string): boolean {
      return Number(run("DELETE FROM claims WHERE id = ? AND user_id = ?", claimId, userId).changes) > 0;
    },

    allTurns(userId: string): Turn[] {
      return all("SELECT * FROM turns WHERE user_id = ? ORDER BY ts", userId).map(toTurn);
    },

    allClaims(userId: string): Claim[] {
      return hydrateClaims(all("SELECT * FROM claims WHERE user_id = ? ORDER BY as_of, rowid", userId));
    },

    between(userId: string, start: number, end: number, excludeConversation: string): Turn[] {
      return all(
        "SELECT * FROM turns WHERE user_id = ? AND ts >= ? AND ts < ? AND conversation_id != ? ORDER BY ts",
        userId,
        start,
        end,
        excludeConversation,
      ).map(toTurn);
    },

    search(userId: string, match: string, excludeConversation: string, limit: number): Turn[] {
      try {
        return all(
          `SELECT turns.* FROM turns_fts JOIN turns ON turns.id = turns_fts.turn_id
           WHERE turns_fts MATCH ? AND turns_fts.user_id = ? AND turns.conversation_id != ?
           ORDER BY bm25(turns_fts) LIMIT ?`,
          match,
          userId,
          excludeConversation,
          limit,
        ).map(toTurn);
      } catch {
        return [];
      }
    },

    recent(userId: string, excludeConversation: string, limit: number): Turn[] {
      return all(
        "SELECT * FROM turns WHERE user_id = ? AND conversation_id != ? ORDER BY ts DESC LIMIT ?",
        userId,
        excludeConversation,
        limit,
      )
        .map(toTurn)
        .reverse();
    },

    countOther(userId: string, excludeConversation: string): number {
      const row = all("SELECT COUNT(*) AS n FROM turns WHERE user_id = ? AND conversation_id != ?", userId, excludeConversation)[0];
      return Number(row?.n ?? 0);
    },

    conversations(userId: string): ConversationSummary[] {
      return all(
        `SELECT conversation_id AS id, MAX(ts) AS ts, COUNT(*) AS turns,
                (SELECT question FROM turns t2 WHERE t2.user_id = t.user_id AND t2.conversation_id = t.conversation_id ORDER BY ts LIMIT 1) AS title
         FROM turns t WHERE user_id = ? GROUP BY conversation_id ORDER BY MAX(ts) DESC LIMIT 200`,
        userId,
      ).map((r) => ({ id: String(r.id), ts: Number(r.ts), turns: Number(r.turns), title: String(r.title ?? "") }));
    },

    conversation(userId: string, conversationId: string): Turn[] {
      return all("SELECT * FROM turns WHERE user_id = ? AND conversation_id = ? ORDER BY ts", userId, conversationId).map(toTurn);
    },

    addDocument(userId: string, conversationId: string, doc: Doc): void {
      run(
        "INSERT INTO documents (id, user_id, conversation_id, name, text, pages, bytes, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        doc.id,
        userId,
        conversationId,
        doc.name,
        doc.text,
        doc.pages,
        doc.bytes,
        doc.ts,
      );
    },

    documents(userId: string, conversationId: string): Doc[] {
      return all("SELECT * FROM documents WHERE user_id = ? AND conversation_id = ? ORDER BY ts, name", userId, conversationId).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        text: String(r.text),
        pages: Number(r.pages),
        bytes: Number(r.bytes),
        ts: Number(r.ts),
      }));
    },

    deleteDocument(userId: string, id: string): boolean {
      return Number(run("DELETE FROM documents WHERE user_id = ? AND id = ?", userId, id).changes) > 0;
    },

    deleteConversation(userId: string, conversationId: string): number {
      return transaction(() => {
        run("DELETE FROM documents WHERE user_id = ? AND conversation_id = ?", userId, conversationId);
        run("DELETE FROM turns_fts WHERE turn_id IN (SELECT id FROM turns WHERE user_id = ? AND conversation_id = ?)", userId, conversationId);
        return Number(run("DELETE FROM turns WHERE user_id = ? AND conversation_id = ?", userId, conversationId).changes);
      });
    },

    deleteAll(userId: string): number {
      return transaction(() => {
        run("DELETE FROM turns_fts WHERE user_id = ?", userId);
        run("DELETE FROM traces WHERE user_id = ?", userId);
        run("DELETE FROM documents WHERE user_id = ?", userId);
        return Number(run("DELETE FROM turns WHERE user_id = ?", userId).changes);
      });
    },

    count(userId: string): number {
      return Number(all("SELECT COUNT(*) AS n FROM turns WHERE user_id = ?", userId)[0]?.n ?? 0);
    },

    addTrace(trace: { id: string; userId: string; conversationId: string; ts: number; ms: number; model: string; question: string; data: unknown }): void {
      run(
        "INSERT OR REPLACE INTO traces (id, user_id, conversation_id, ts, ms, model, question, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        trace.id,
        trace.userId,
        trace.conversationId,
        trace.ts,
        trace.ms,
        trace.model,
        trace.question,
        JSON.stringify(trace.data),
      );
    },

    trace(userId: string, id: string): unknown | null {
      const row = all("SELECT data FROM traces WHERE user_id = ? AND id = ?", userId, id)[0];
      if (!row) return null;
      try {
        return JSON.parse(String(row.data));
      } catch {
        return null;
      }
    },

    traces(userId: string, limit = 50): TraceSummary[] {
      return all("SELECT id, ts, ms, model, question FROM traces WHERE user_id = ? ORDER BY ts DESC LIMIT ?", userId, limit).map((r) => ({
        id: String(r.id),
        ts: Number(r.ts),
        ms: Number(r.ms),
        model: String(r.model),
        question: String(r.question),
      }));
    },
  };
}

export type Store = ReturnType<typeof createStore>;
