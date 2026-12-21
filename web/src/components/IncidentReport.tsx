// Minimal renderer for the incident markdown the pipeline writes (headings, bullets, code fences,
// bold). Avoids pulling in a markdown dependency for a handful of constructs.
function inline(text: string, key: number) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return (
    <span key={key}>
      {parts.map((p, i) =>
        p.startsWith("**") ? <strong key={i} className="text-ink">{p.slice(2, -2)}</strong>
        : p.startsWith("`") ? <code key={i} className="rounded bg-panel2 px-1 text-accent">{p.slice(1, -1)}</code>
        : <span key={i}>{p}</span>,
      )}
    </span>
  );
}

export function IncidentReport({ md }: { md: string }) {
  const lines = md.split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;
  // Consecutive list lines are collected into one <ul>/<ol> so ordered counters reset per block
  // (otherwise sibling <li> share a counter and a 1-item trace renders as "4.").
  const flushList = (items: React.ReactNode[], ordered: boolean) => {
    if (!items.length) return;
    const cls = `ml-4 space-y-0.5 text-sm text-ink/90 ${ordered ? "list-decimal" : "list-disc"}`;
    out.push(ordered
      ? <ol key={out.length} className={cls}>{items}</ol>
      : <ul key={out.length} className={cls}>{items}</ul>);
  };

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      out.push(<pre key={out.length} className="my-2 overflow-x-auto rounded-md border border-border bg-panel2 p-2 font-mono text-xs text-ink">{code.join("\n")}</pre>);
      continue;
    }
    // gather a run of same-type list items
    if (line.startsWith("- ") || /^\d+\. /.test(line)) {
      const ordered = /^\d+\. /.test(line);
      const items: React.ReactNode[] = [];
      while (i < lines.length && (ordered ? /^\d+\. /.test(lines[i]) : lines[i].startsWith("- "))) {
        const text = ordered ? lines[i].replace(/^\d+\. /, "") : lines[i].slice(2);
        items.push(<li key={i}>{inline(text, 0)}</li>);
        i++;
      }
      flushList(items, ordered);
      continue;
    }
    if (line.startsWith("# ")) out.push(<h4 key={out.length} className="mt-1 text-sm font-semibold text-ink">{inline(line.slice(2), 0)}</h4>);
    else if (line.startsWith("## ")) out.push(<h5 key={out.length} className="mt-3 meta-key">{inline(line.slice(3), 0)}</h5>);
    else if (line.trim()) out.push(<p key={out.length} className="text-sm text-ink/90">{inline(line, 0)}</p>);
    i++;
  }
  return <div className="space-y-1.5">{out}</div>;
}
