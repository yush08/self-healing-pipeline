import {
  Bar, BarChart, Cell, ComposedChart, LabelList, Line, ResponsiveContainer,
  Tooltip, XAxis, YAxis, CartesianGrid, Legend,
} from "recharts";
import type { SimResult } from "../lib/types";
import { compactInr, inr, OUTCOME } from "../lib/format";

const AX = "#8793A6";
const GRID = "#1E2A3C";
const dayLabel = (iso: string) => iso.slice(5).replace("-", "/");

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="panel p-4">
      <h4 className="mb-3 text-sm font-semibold text-ink">{title}</h4>
      {children}
    </div>
  );
}

export function RevenueChart({ r }: { r: SimResult }) {
  const tone = OUTCOME[r.outcome]?.tone ?? "warn";
  const chaosColor = tone === "ok" ? "#3FB97A" : tone === "bad" ? "#F0555B" : "#E3B341";

  const trend = [
    ...r.chart.history.map((h) => ({ day: dayLabel(h.day), revenue: h.revenue, rows: h.rows, chaos: false })),
    { day: dayLabel(r.chart.chaos.day), revenue: r.chart.chaos.chosen.revenue, rows: r.chart.chaos.chosen.rows, chaos: true },
  ];

  const compare = [
    { name: "Ground truth", value: r.chart.chaos.truth.revenue, fill: "#3DA9FC" },
    { name: "This pipeline", value: r.chart.chaos.chosen.revenue, fill: chaosColor },
    { name: 'Naive "make it green"', value: r.chart.chaos.naive.revenue, fill: "#F0555B" },
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Daily revenue & orders loaded — 7 clean days, then the chaos day">
        <ResponsiveContainer width="100%" height={240}>
          <ComposedChart data={trend} margin={{ top: 8, right: 8, bottom: 20, left: 8 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="day" stroke={AX} fontSize={11} tickLine={false} />
            <YAxis yAxisId="l" stroke={AX} fontSize={11} tickFormatter={compactInr} width={64} />
            <YAxis yAxisId="r" orientation="right" stroke={AX} fontSize={11} width={40} />
            <Tooltip
              contentStyle={{ background: "#0D1320", border: "1px solid #1E2A3C", borderRadius: 8, fontSize: 12 }}
              labelStyle={{ color: "#D6DEEA" }}
              formatter={(v: number, n: string) => (n === "revenue" ? [inr(v), "revenue"] : [v, "orders"])}
            />
            <Legend wrapperStyle={{ fontSize: 11 }} verticalAlign="top" height={24} />
            <Bar yAxisId="l" dataKey="revenue" name="revenue" radius={[3, 3, 0, 0]} isAnimationActive={false}>
              {trend.map((d, i) => <Cell key={i} fill={d.chaos ? chaosColor : "#2C4A6B"} />)}
            </Bar>
            <Line yAxisId="r" dataKey="rows" name="orders" stroke="#D6DEEA" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Chaos day — what each strategy loaded vs the truth">
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={compare} margin={{ top: 8, right: 8, bottom: 20, left: 8 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="name" stroke={AX} fontSize={11} tickLine={false} interval={0} />
            <YAxis stroke={AX} fontSize={11} tickFormatter={compactInr} width={64} />
            <Tooltip
              cursor={{ fill: "#ffffff08" }}
              contentStyle={{ background: "#0D1320", border: "1px solid #1E2A3C", borderRadius: 8, fontSize: 12 }}
              formatter={(v: number) => [inr(v), "revenue loaded"]}
            />
            <Bar dataKey="value" radius={[3, 3, 0, 0]} isAnimationActive={false}>
              {compare.map((d, i) => <Cell key={i} fill={d.fill} />)}
              <LabelList dataKey="value" position="top" fontSize={11} fill="#D6DEEA" formatter={(v: number) => compactInr(v)} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        <p className="mt-2 text-xs text-muted">
          A bar far from ground truth is a <span className="text-bad">silent corruption</span> — the job went green but the numbers are wrong.
        </p>
      </Card>
    </div>
  );
}
