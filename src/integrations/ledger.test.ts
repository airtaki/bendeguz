import { describe, expect, it, vi } from "vitest";
import {
  createLedgerClient,
  ledgerReports,
  type LedgerPool,
  type SummaryRow,
} from "./ledger";

const ledgerWith = (rows: unknown[]) => {
  const pool = {
    query: vi.fn<LedgerPool["query"]>(async () => ({ rows })),
    end: vi.fn(async () => {}),
  };
  const ledger = createLedgerClient({ url: "postgres://ledger.test/x" }, pool);
  return { pool, ledger };
};

const summaryRow: SummaryRow = {
  category: "Tagdíj",
  partner: null,
  month: null,
  year: null,
  campaign: null,
  project: null,
  amount: 1000,
};

describe("createLedgerClient", () => {
  it("passes a year as its first and last day, and filters as parameters", async () => {
    const { pool, ledger } = ledgerWith([summaryRow]);

    const rows = await ledger.summarize({
      direction: "income",
      groupBy: ["category"],
      year: 2026,
      category: "x'; DROP TABLE entry; --",
    });

    expect(rows).toEqual([summaryRow]);
    const [sql, values] = pool.query.mock.calls[0];
    expect(sql).not.toContain("DROP TABLE");
    expect(values).toEqual([
      ["category"],
      "income",
      "2026-01-01",
      "2026-12-31",
      "x'; DROP TABLE entry; --",
      null,
    ]);
  });

  it("asks for every year without one", async () => {
    const { pool, ledger } = ledgerWith([]);
    await ledger.summarize({ direction: "expense", groupBy: ["year"] });
    expect(pool.query.mock.calls[0][1]).toEqual([
      ["year"],
      "expense",
      null,
      null,
      null,
      null,
    ]);
  });

  it("reads every report from the views made for it", async () => {
    const { pool, ledger } = ledgerWith([{ year: 2026, joined: 3 }]);
    for (const report of ledgerReports) {
      expect(await ledger.report(report)).toEqual([{ year: 2026, joined: 3 }]);
    }
    for (const [sql] of pool.query.mock.calls) {
      expect(sql).toMatch(/FROM ai\.\w+/);
    }
  });

  it("rejects rows it does not expect", async () => {
    // What the driver makes of a numeric column without a cast.
    const { ledger } = ledgerWith([{ ...summaryRow, amount: "1000.00" }]);
    await expect(
      ledger.summarize({ direction: "income", groupBy: ["category"] }),
    ).rejects.toThrow("Unexpected rows from the ledger");
  });

  it("says why the database failed, even if the error has only a code", async () => {
    const { pool, ledger } = ledgerWith([]);
    pool.query.mockRejectedValueOnce(
      Object.assign(new AggregateError([]), { code: "ECONNREFUSED" }),
    );
    await expect(ledger.report("campaigns")).rejects.toThrow(
      "The ledger's database failed: ECONNREFUSED",
    );
  });

  it("fails when the ledger does not tell its status", async () => {
    const { ledger } = ledgerWith([]);
    await expect(ledger.coverage()).rejects.toThrow("did not tell its status");
  });

  it("closes its connections", async () => {
    const { pool, ledger } = ledgerWith([]);
    await ledger.close();
    expect(pool.end).toHaveBeenCalledOnce();
  });
});
