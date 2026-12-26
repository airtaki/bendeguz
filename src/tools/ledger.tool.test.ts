import { describe, expect, it, vi } from "vitest";
import type {
  LedgerClient,
  LedgerCoverage,
  ReportRow,
  SummaryRow,
} from "../integrations/ledger";
import { executeTool } from "./define";
import { createLedgerTools } from "./ledger.tool";

const about =
  "This year (idén) is 2026, last year (tavaly) is 2025. " +
  "The books cover 2025-03-01 to 2026-11-30.";

const summaryRow = (row: Partial<SummaryRow>): SummaryRow => ({
  category: null,
  partner: null,
  month: null,
  year: null,
  campaign: null,
  project: null,
  amount: 0,
  ...row,
});

const toolsWith = ({
  summary = [],
  report = [],
  coverage = {},
}: {
  summary?: SummaryRow[];
  report?: ReportRow[];
  coverage?: Partial<LedgerCoverage>;
}) => {
  const ledger = {
    summarize: vi.fn<LedgerClient["summarize"]>(async () => summary),
    report: vi.fn<LedgerClient["report"]>(async () => report),
    coverage: vi.fn(async () => ({
      from: "2025-03-01",
      until: "2026-11-30",
      unbooked: 0,
      ...coverage,
    })),
    close: vi.fn(async () => {}),
  };
  const tools = createLedgerTools(ledger, {
    now: () => new Date(2026, 11, 5),
  });
  return {
    ledger,
    call: (name: string, args: object) =>
      executeTool(tools, name, JSON.stringify(args)),
  };
};

const byCategory = { direction: "expense", group_by: ["category"] };

describe("club_finances", () => {
  it("lists the sums with their total and the period of the books", async () => {
    const { call } = toolsWith({
      summary: [
        summaryRow({ category: "Mezek", amount: 3000 }),
        summaryRow({ category: "Bankköltség", amount: 500.5 }),
      ],
    });
    expect(await call("club_finances", { ...byCategory, period: "2026" })).toBe(
      [
        about,
        "category | expense in HUF",
        "Mezek | 3000",
        "Bankköltség | 500.5",
        "Total of all rows: 3500.5",
      ].join("\n"),
    );
  });

  it.each([
    ["this_year", 2026],
    ["last_year", 2025],
    ["2024", 2024],
    ["all", undefined],
  ])("understands the period %s", async (period, year) => {
    const { ledger, call } = toolsWith({});
    await call("club_finances", { ...byCategory, period });
    expect(ledger.summarize).toHaveBeenCalledWith(
      expect.objectContaining({ year }),
    );
  });

  it("explains a period it does not understand", async () => {
    const { ledger, call } = toolsWith({});
    expect(
      await call("club_finances", { ...byCategory, period: "tavaly" }),
    ).toContain("must be this_year, last_year, all or a year");
    expect(ledger.summarize).not.toHaveBeenCalled();
  });

  it("shows two groups, and a dash for what a row does not have", async () => {
    const { call } = toolsWith({
      summary: [
        summaryRow({ year: 2026, project: "Mez 2", amount: 20 }),
        summaryRow({ year: 2026, amount: 10 }),
      ],
    });
    const result = await call("club_finances", {
      direction: "income",
      period: "all",
      group_by: ["year", "project"],
    });
    expect(result).toContain(
      "year | project | income in HUF\n2026 | Mez 2 | 20\n2026 | – | 10\n",
    );
  });

  it("ignores empty filters and a group given twice", async () => {
    const { ledger, call } = toolsWith({});
    await call("club_finances", {
      direction: "income",
      period: "all",
      group_by: ["partner", "partner"],
      category: "",
      partner: " ",
    });
    expect(ledger.summarize).toHaveBeenCalledWith({
      direction: "income",
      groupBy: ["partner"],
      year: undefined,
      category: undefined,
      partner: undefined,
    });
  });

  it("leaves out the smallest rows of a long list, but not from the total", async () => {
    const { call } = toolsWith({
      summary: Array.from({ length: 200 }, (_, i) =>
        summaryRow({
          partner: `Egy meglehetősen hosszú nevű partner Kft. ${i}`,
          category: "Egy meglehetősen hosszú nevű kategória",
          amount: 1000,
        }),
      ),
    });
    const result = await call("club_finances", {
      direction: "expense",
      period: "all",
      group_by: ["partner", "category"],
    });
    expect(result).toContain("(170 smaller rows are left out.)");
    // Also proves that executeTool did not cut the result.
    expect(result).toMatch(/Total of all rows: 200000$/);
  });

  it("says when nothing matches, and how to go on", async () => {
    const { call } = toolsWith({});
    expect(
      await call("club_finances", {
        ...byCategory,
        period: "all",
        category: "nincs ilyen",
      }),
    ).toContain("Nothing is booked that matches.");
  });

  it("tells about transactions that are not booked yet", async () => {
    const { call } = toolsWith({ coverage: { unbooked: 4 } });
    expect(
      await call("club_finances", { ...byCategory, period: "all" }),
    ).toContain("4 bank transactions are not booked yet");
  });

  it("reports a database that does not answer", async () => {
    const { ledger, call } = toolsWith({});
    ledger.summarize.mockRejectedValue(new Error("connect ECONNREFUSED"));
    expect(await call("club_finances", { ...byCategory, period: "all" })).toBe(
      "Error executing tool club_finances: connect ECONNREFUSED",
    );
  });
});

describe("club_report", () => {
  it("shows a report as a table", async () => {
    const { ledger, call } = toolsWith({
      report: [
        { campaign: "Futunk", running: true, adoptions: 2, donated: 3000 },
        {
          campaign: "Újra futunk",
          running: false,
          adoptions: 0,
          donated: null,
        },
      ],
    });
    expect(await call("club_report", { report: "campaigns" })).toBe(
      [
        about,
        "campaign | running | adoptions | donated",
        "Futunk | true | 2 | 3000",
        "Újra futunk | false | 0 | –",
      ].join("\n"),
    );
    expect(ledger.report).toHaveBeenCalledWith("campaigns");
  });

  it("says when a report is empty", async () => {
    const { call } = toolsWith({});
    expect(await call("club_report", { report: "jersey_orders" })).toBe(
      `${about}\nThe report is empty.`,
    );
  });

  it("offers only the reports there are", async () => {
    const { ledger, call } = toolsWith({});
    expect(await call("club_report", { report: "debts" })).toContain(
      "Invalid arguments for tool club_report",
    );
    expect(ledger.report).not.toHaveBeenCalled();
  });
});
