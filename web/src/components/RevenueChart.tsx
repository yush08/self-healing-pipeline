import {
  Bar, BarChart, Cell, ComposedChart, LabelList, Line, ResponsiveContainer,
  Tooltip, XAxis, YAxis, CartesianGrid, Legend,
} from "recharts";
import type { SimResult } from "../lib/types";
import { compactInr, inr, OUTCOME } from "../lib/format";

const AX = "#8b8b92";
const GRID = "#2a2a2e";
const HIST = "#3a3a42";
const TRUTH = "#5aa2ff";
const BAD = "#ff6b6b";
const OK = "#3ecf8e";
const WARN = "#e3b341";
const TIP = { background: "#1c1c1f", border: "1px solid #2a2a2e", borderRadius: 10, fontSize: 12 };
const dnum = (iso: string) => iso.slice(8, 10); // day-of-month only — short enough for mobile

function Card({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="panel p-4">
      <h3 className="mb-3 text-sm font-semibold text-ink">{title}</h3>
      {children}
    </div>
  );
}

export function RevenueChart({ r }: { r: SimResult }) {
  const tone = OUTCOME[r.outcome]?.tone ?? "warn";
  const chaosColor = tone === "ok" ? OK : tone === "bad" ? BAD : WARN;
  const c = r.chart.chaos;
  // "stopped" = this pipeline published nothing and paged on-call. Revenue isn't what broke, so
  // the comparison is rows published, and the held day must not read as a crash to zero.
  const stopped = !r.loaded;
  const chaosNum = dnum(c.day);

  const trend = [
    ...r.chart.history.map((h) => ({ day: dnum(h.day), revenue: h.revenue, rows: h.rows, chaos: false })),
    { day: chaosNum, revenue: c.chosen.revenue, rows: stopped ? null : c.chosen.rows, chaos: true },
  ];

  const DayTick = ({ x, y, payload }: any) => {
    const isChaos = payload.value === chaosNum;
    const sub = stopped ? "held" : "chaos";
    const col = stopped ? AX : chaosColor;
    return (
      <g transform={`translate(${x},${y})`}>
        <text y={12} textAnchor="middle" fontSize={12} fill={isChaos ? col : AX} fontWeight={isChaos ? 700 : 400}>{payload.value}</text>
        {isChaos && <text y={25} textAnchor="middle" fontSize={11} fontWeight={600} fill={col}>{sub}</text>}
      </g>
    );
  };

  const revCompare = [
    { name: "Ground truth", value: c.truth.revenue, fill: TRUTH },
    { name: "This pipeline", value: c.chosen.revenue, fill: chaosColor },
    { name: "Naive fix", value: c.naive.revenue, fill: BAD },
  ];
  const rowsCompare = [
    { name: "Clean day", value: c.truth.rows, fill: TRUTH },
    { name: "This pipeline", value: 0, fill: HIST },
    { name: "Naive fix", value: c.naive.rows, fill: BAD },
  ];
  const firstViol = r.violations[0];
  const delivered = c.delivered;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={stopped ? "Daily revenue & orders — 7 clean days, then the day held for review" : "Daily revenue & orders loaded — 7 clean days, then the chaos day"}>
        <ResponsiveContainer width="100%" height={248}>
          <ComposedChart data={trend} margin={{ top: 8, right: 8, bottom: 26, left: 8 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="day" stroke={AX} tick={<DayTick />} tickLine={false} interval={0} height={40} />
            <YAxis yAxisId="l" stroke={AX} fontSize={12} tickFormatter={compactInr} width={64} />
            <YAxis yAxisId="r" orientation="right" stroke={AX} fontSize={12} width={40} />
            <Tooltip
              contentStyle={TIP}
              labelStyle={{ color: "#ededed" }}
              formatter={(v: number, n: string) => (n === "revenue" ? [inr(v), "revenue"] : [v, "orders"])}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} verticalAlign="top" height={24} formatter={(v: string) => <span style={{ color: "#b8b8bd" }}>{v}</span>} />
            <Bar yAxisId="l" dataKey="revenue" name="revenue" fill={HIST} radius={[3, 3, 0, 0]} isAnimationActive={false}>
              {trend.map((d, i) => <Cell key={i} fill={d.chaos && !stopped ? chaosColor : HIST} />)}
            </Bar>
            <Line yAxisId="r" dataKey="rows" name="orders" stroke="#ededed" strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls={false} />
          </ComposedChart>
        </ResponsiveContainer>
        {stopped && (
          <p className="mt-2 text-xs text-muted">
            Day {chaosNum} was <span className="text-ink">held for review</span> — nothing was published, so there is no bar for it.
          </p>
        )}
      </Card>

      {stopped ? (
        <Card title="Day held — rows published by each strategy">
          <ResponsiveContainer width="100%" height={248}>
            <BarChart data={rowsCompare} margin={{ top: 16, right: 8, bottom: 8, left: 8 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="name" stroke={AX} fontSize={12} tickLine={false} interval={0} />
              <YAxis stroke={AX} fontSize={12} width={44} allowDecimals={false} />
              <Tooltip cursor={{ fill: "#ffffff08" }} contentStyle={TIP} formatter={(v: number) => [`${v} rows`, "published"]} />
              <Bar dataKey="value" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                {rowsCompare.map((d, i) => <Cell key={i} fill={d.fill} />)}
                <LabelList dataKey="value" position="top" fontSize={12} fill="#ededed" formatter={(v: number) => `${v}`} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <p className="mt-2 text-xs text-muted">
            The {r.source} feed delivered {delivered ?? 0} rows{firstViol ? <> — <span className="text-warn">{firstViol.message}</span></> : null}.
            The naive fix published {c.naive.rows} unverified rows; this pipeline published <span className="text-ink">0</span> and paged on-call.
          </p>
        </Card>
      ) : (
        <Card title="Chaos day — what each strategy loaded vs the truth">
          <ResponsiveContainer width="100%" height={248}>
            <BarChart data={revCompare} margin={{ top: 16, right: 8, bottom: 8, left: 8 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="name" stroke={AX} fontSize={12} tickLine={false} interval={0} />
              <YAxis stroke={AX} fontSize={12} tickFormatter={compactInr} width={64} />
              <Tooltip cursor={{ fill: "#ffffff08" }} contentStyle={TIP} formatter={(v: number) => [inr(v), "revenue loaded"]} />
              <Bar dataKey="value" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                {revCompare.map((d, i) => <Cell key={i} fill={d.fill} />)}
                <LabelList dataKey="value" position="top" fontSize={12} fill="#ededed" formatter={(v: number) => compactInr(v)} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <p className="mt-2 text-xs text-muted">
            A bar far from ground truth is a <span className="text-bad">silent corruption</span> — the job went green but the numbers are wrong.
          </p>
        </Card>
      )}
    </div>
  );
}
