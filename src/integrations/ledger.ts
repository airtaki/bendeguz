import pg from "pg";
import { z } from "zod";
import { trace } from "../libs/log.lib";

/** What the club's money can be grouped by. */
export const ledgerGroups = [
  "category",
  "partner",
  "month",
  "year",
  "campaign",
  "project",
] as const;
export type LedgerGroup = (typeof ledgerGroups)[number];

export type LedgerSummary = {
  direction: "income" | "expense";
  groupBy: LedgerGroup[];
  /** Missing: every year in the books. */
  year?: number;
  /** A part of the name is enough for either. */
  category?: string;
  partner?: string;
};

/**
 * The reports the ledger has ready, one view each. Columns are listed one by
 * one: a new column of a view does not reach the model by itself. Dates are
 * read as text and amounts as numbers, since the driver would turn them into
 * a Date and a string.
 */
const reportQueries = {
  campaigns: `
    SELECT campaign, beneficiary, starts_on::text, ends_on::text, running,
           adoptions::int, distance_km::int, donated::float8,
           passed_on::float8, not_yet_passed_on::float8
      FROM ai.campaigns ORDER BY campaigns.starts_on`,
  membership_fees: `
    SELECT year, members::int, paid_members::int, partial_members::int,
           unpaid_members::int, due_total::float8, paid_total::float8,
           outstanding_total::float8
      FROM ai.membership_fee_stats ORDER BY year`,
  jersey_orders: `
    SELECT project, members::int, due_total::float8, paid_total::float8,
           outstanding_total::float8, members_in_debt::int, cost::float8,
           club_contribution::float8
      FROM ai.jersey_orders ORDER BY project`,
  member_growth: `
    SELECT year, joined::int, still_active::int
      FROM ai.member_growth ORDER BY year`,
  account_balances: `
    SELECT account, balance::float8, last_booked_on::text
      FROM ai.account_balances ORDER BY account`,
};
export type LedgerReport = keyof typeof reportQueries;
export const ledgerReports = Object.keys(reportQueries) as [LedgerReport];

const reportRow = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);
export type ReportRow = z.infer<typeof reportRow>;

/** The ledger's function returns every group; those not asked for are null. */
const summaryRow = z.object({
  category: z.string().nullable(),
  partner: z.string().nullable(),
  month: z.string().nullable(),
  year: z.number().nullable(),
  campaign: z.string().nullable(),
  project: z.string().nullable(),
  amount: z.number(),
});
export type SummaryRow = z.infer<typeof summaryRow>;

const coverageRow = z.object({
  from: z.string().nullable(),
  until: z.string().nullable(),
  unbooked: z.number(),
});
/** The period the books cover, and how many bank transactions they lack. */
export type LedgerCoverage = z.infer<typeof coverageRow>;

export type LedgerConfig = { url: string };

export type LedgerClient = {
  /** Sums income or expenses, the largest first; both are positive. */
  summarize(summary: LedgerSummary): Promise<SummaryRow[]>;
  report(report: LedgerReport): Promise<ReportRow[]>;
  coverage(): Promise<LedgerCoverage>;
  close(): Promise<void>;
};

/** The part of pg's connection pool used here; tests pass in a fake. */
export type LedgerPool = {
  query(sql: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  end(): Promise<void>;
};

/**
 * Connects on the first query, not at startup: Bendegúz starts without the
 * database too, and a question then ends in an error the model can explain.
 */
function createPool({ url }: LedgerConfig): LedgerPool {
  const pool = new pg.Pool({
    connectionString: url,
    max: 2,
    connectionTimeoutMillis: 5_000,
    query_timeout: 10_000,
    // An idle connection does not keep the command line from exiting.
    allowExitOnIdle: true,
  });
  // Without a listener, a database restart would take Bendegúz down with it.
  pool.on("error", (e) => trace(`Ledger connection lost: ${e.message}`));
  return pool;
}

/**
 * Client for the club's ledger, a PostgreSQL database. It reads only the views
 * and the function of the `ai` schema, made for this; the queries are fixed,
 * and what the model gives is always passed as a parameter.
 */
export function createLedgerClient(
  config: LedgerConfig,
  pool: LedgerPool = createPool(config),
): LedgerClient {
  async function rows<S extends z.ZodType>(
    schema: S,
    sql: string,
    values?: unknown[],
  ): Promise<z.infer<S>[]> {
    const result = await pool.query(sql, values).catch((e) => {
      // Node's error for a "localhost" that refuses both IPv4 and IPv6 has no
      // message, only a code.
      const { message, code } = e as NodeJS.ErrnoException;
      throw new Error(`The ledger's database failed: ${message || code}`);
    });
    const parsed = z.array(schema).safeParse(result.rows);
    if (!parsed.success) {
      throw new Error(
        `Unexpected rows from the ledger:\n${z.prettifyError(parsed.error)}`,
      );
    }
    return parsed.data;
  }

  return {
    summarize: ({ direction, groupBy, year, category, partner }) =>
      rows(
        summaryRow,
        `SELECT category_name AS category, partner_name AS partner, month,
                year, campaign_name AS campaign, project_name AS project,
                (CASE WHEN $2 = 'expense' THEN -total ELSE total END)::float8
                  AS amount
           FROM ai.summarize($1::text[], direction => $2::text,
                             date_from => $3::date, date_to => $4::date,
                             category => $5::text, partner => $6::text)
          ORDER BY amount DESC`,
        [
          groupBy,
          direction,
          year ? `${year}-01-01` : null,
          year ? `${year}-12-31` : null,
          category ?? null,
          partner ?? null,
        ],
      ),

    report: (report) => rows(reportRow, reportQueries[report]),

    async coverage() {
      const [coverage] = await rows(
        coverageRow,
        `SELECT (SELECT min(first_date) FROM ai.yearly_summary)::text AS "from",
                bank_data_until::text AS until,
                unbooked_transactions::int AS unbooked
           FROM ai.data_status`,
      );
      if (!coverage) throw new Error("The ledger did not tell its status.");
      return coverage;
    },

    close: () => pool.end(),
  };
}
