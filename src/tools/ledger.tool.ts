import { z } from "zod";
import {
  ledgerGroups,
  ledgerReports,
  type LedgerClient,
  type LedgerCoverage,
  type ReportRow,
} from "../integrations/ledger";
import { defineTool, type AnyTool } from "./define";

/** Keeps a result below the length at which executeTool would cut it. */
const maxRows = 30;

const row = (cells: unknown[]) => cells.map((c) => c ?? "–").join(" | ");

/**
 * Says which year is which: a model does not know today's date, and takes
 * "the books start in 2025" for "nothing is known about last year".
 */
const describeCoverage = (
  { from, until, unbooked }: LedgerCoverage,
  thisYear: number,
) =>
  `This year (idén) is ${thisYear}, last year (tavaly) is ${thisYear - 1}. ` +
  `The books cover ${from} to ${until}` +
  (unbooked
    ? `; ${unbooked} bank transactions are not booked yet, so they are missing here.`
    : ".");

/** The columns of a report's rows once, then a line for each row. */
const formatReport = (rows: ReportRow[]) =>
  [row(Object.keys(rows[0])), ...rows.map((r) => row(Object.values(r)))].join(
    "\n",
  );

/** The tools that answer questions about the club's money, from its ledger. */
export function createLedgerTools(
  ledger: LedgerClient,
  { now = () => new Date() }: { now?: () => Date } = {},
): AnyTool[] {
  return [
    defineTool({
      name: "club_finances",
      description:
        "The booked income or expenses of the user's running club (egyesület) " +
        "in HUF, summed in the groups you ask for, the largest first. Use it " +
        "when the user asks what 'we' (the club) spent money on, where our " +
        "income came from, whom we paid, or how that changed. Group by " +
        "category for what (mire) and where from (honnan), by partner only " +
        "for whom (kinek) and who (ki): most donations arrive through a " +
        "payment company, which is not where they come from. Donations " +
        "collected in campaigns are income, passing them on is an expense. " +
        "Always tell the amounts too.",
      schema: z.object({
        direction: z.enum(["income", "expense"]),
        period: z
          .string()
          .regex(/^(this_year|last_year|all|20\d\d)$/, {
            error: "must be this_year, last_year, all or a year, e.g. 2026",
          })
          .describe(
            "this_year (idén), last_year (tavaly), all, or a year the user " +
              "named, e.g. 2026. To compare years: all, grouped by year.",
          ),
        group_by: z
          .array(z.enum(ledgerGroups))
          .min(1)
          .max(2)
          .describe("One or two groups. A project is a jersey order (mez)."),
        category: z
          .string()
          .trim()
          .optional()
          .describe(
            "Only this category: a part of its Hungarian name, e.g. 'tagdíj'.",
          ),
        partner: z
          .string()
          .trim()
          .optional()
          .describe("Only this partner: a part of the name."),
      }),
      run: async ({ direction, period, group_by, category, partner }) => {
        const thisYear = now().getFullYear();
        const year = {
          this_year: thisYear,
          last_year: thisYear - 1,
          all: undefined,
        };
        const groupBy = [...new Set(group_by)];
        const [coverage, rows] = await Promise.all([
          ledger.coverage(),
          ledger.summarize({
            direction,
            groupBy,
            year: period in year ? year[period as keyof typeof year] : +period,
            // A model may send "" for what it leaves out.
            category: category || undefined,
            partner: partner || undefined,
          }),
        ]);

        const about = describeCoverage(coverage, thisYear);
        if (!rows.length) {
          return (
            `${about}\nNothing is booked that matches. If you filtered by ` +
            "category or partner, group by it without the filter to see the names."
          );
        }
        const total = rows.reduce((sum, r) => sum + r.amount, 0);
        const left = rows.length - maxRows;
        return [
          about,
          row([...groupBy, `${direction} in HUF`]),
          ...rows
            .slice(0, maxRows)
            .map((r) => row([...groupBy.map((g) => r[g]), r.amount])),
          ...(left > 0 ? [`(${left} smaller rows are left out.)`] : []),
          `Total of all rows: ${total}`,
        ].join("\n");
      },
    }),

    defineTool({
      name: "club_report",
      description:
        "A ready-made report about the user's running club (egyesület), " +
        "amounts in HUF. campaigns: every fundraising campaign, with its " +
        "adopted runs (örökbefogadás) and donations; membership_fees: how " +
        "many members paid the fee (tagdíj) of each year and how much is " +
        "missing; jersey_orders: what the members owe and paid for each " +
        "jersey order (mezrendelés), and its cost; member_growth: how many " +
        "joined in each year; account_balances: the money on the accounts. " +
        "The reports do not name members.",
      schema: z.object({ report: z.enum(ledgerReports) }),
      run: async ({ report }) => {
        const [coverage, rows] = await Promise.all([
          ledger.coverage(),
          ledger.report(report),
        ]);
        const about = describeCoverage(coverage, now().getFullYear());
        return `${about}\n${rows.length ? formatReport(rows) : "The report is empty."}`;
      },
    }),
  ];
}
