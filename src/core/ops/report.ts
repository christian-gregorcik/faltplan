// Morgonrapporten: kör kontrollerna på alla firmor och sammanfattar.

import { addDays, fmtDate } from '../dates';
import { CATEGORY_LABEL, checkOrg, pct, SEVERITY_RANK } from './checks';
import type { Finding, MorningReport, OrgData, OrgStatus, OrgSummary } from './types';

const STATUS_ORDER: Record<OrgStatus, number> = { röd: 0, gul: 1, grön: 2 };

function statusOf(findings: Finding[]): OrgStatus {
  if (findings.some((f) => f.severity === 'kritisk')) return 'röd';
  if (findings.some((f) => f.severity === 'varning')) return 'gul';
  return 'grön';
}

export function buildMorningReport(orgs: OrgData[], today: string, now: Date = new Date()): MorningReport {
  const summaries: OrgSummary[] = orgs.map((org) => {
    const { findings, metrics } = checkOrg(org, today, now);
    return { orgId: org.id, orgName: org.name, status: statusOf(findings), metrics, findings };
  });
  summaries.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      (b.findings[0]?.weight ?? 0) - (a.findings[0]?.weight ?? 0) ||
      a.orgName.localeCompare(b.orgName, 'sv'),
  );

  // Kritiska fynd går alltid före varningar, sedan efter vikt.
  const all = summaries
    .flatMap((s) => s.findings)
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.weight - a.weight);
  // Topp tre, högst ett fynd per firma, så att en firma med många fel inte tar alla platser.
  const top: Finding[] = [];
  for (const f of all) {
    if (top.length === 3) break;
    if (f.severity !== 'info' && !top.some((t) => t.orgId === f.orgId)) top.push(f);
  }

  const errorTrend = Array.from({ length: 14 }, (_, i) => {
    const date = addDays(today, i - 13);
    const count = orgs.reduce(
      (sum, o) => sum + o.events.filter((e) => e.level === 'error' && e.at.slice(0, 10) === date).length,
      0,
    );
    return { date, count };
  });

  return {
    date: today,
    generatedAt: now.toISOString(),
    orgs: summaries,
    top,
    totals: {
      orgs: summaries.length,
      red: summaries.filter((s) => s.status === 'röd').length,
      yellow: summaries.filter((s) => s.status === 'gul').length,
      green: summaries.filter((s) => s.status === 'grön').length,
      critical: all.filter((f) => f.severity === 'kritisk').length,
      warnings: all.filter((f) => f.severity === 'varning').length,
      errors24h: summaries.reduce((s, o) => s + o.metrics.errors24h, 0),
      techs: summaries.reduce((s, o) => s + o.metrics.activeTechs, 0),
      jobsNext5Days: summaries.reduce((s, o) => s + o.metrics.jobsNext5Days, 0),
    },
    errorTrend,
  };
}

const DOT: Record<OrgStatus, string> = { röd: '🔴', gul: '🟡', grön: '🟢' };
/** Ett lodstreck i ett firmanamn skulle dela tabellcellen. */
const cell = (text: string) => text.replace(/\|/g, '\\|');

/** Ett tal med rätt form av ordet: "1 varning", "2 varningar". */
export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Rapporten som text (Markdown), för mejl och Slack. */
export function reportToMarkdown(r: MorningReport): string {
  const t = r.totals;
  const lines: string[] = [
    `# Morgonrapport ${fmtDate(r.date)}`,
    '',
    `${count(t.orgs, 'firma', 'firmor')}: ${t.red} röda, ${t.yellow} gula, ${t.green} gröna. ` +
      `${count(t.critical, 'kritiskt fynd', 'kritiska fynd')}, ${count(t.warnings, 'varning', 'varningar')}, ` +
      `${t.errors24h} fel senaste dygnet. ` +
      `${t.techs} tekniker och ${t.jobsNext5Days} jobb de närmaste fem arbetsdagarna.`,
    '',
    '## Gör idag',
    '',
  ];
  if (!r.top.length) lines.push('Inget som kräver åtgärd.');
  r.top.forEach((f, i) => {
    lines.push(`${i + 1}. **${f.orgName}: ${f.title}.** ${f.detail} *${f.action}*`);
  });
  lines.push(
    '',
    '## Alla firmor',
    '',
    '| | Firma | Fynd | Beläggning | Fel 24 h | Egenkontroll |',
    '|---|---|---|---|---|---|',
  );
  for (const o of r.orgs) {
    const m = o.metrics;
    lines.push(
      `| ${DOT[o.status]} | ${cell(o.orgName)} | ${o.findings.filter((f) => f.severity !== 'info').length} | ${pct(m.utilization)} | ${m.errors24h} | ${pct(m.checklistRate)} |`,
    );
  }
  for (const o of r.orgs.filter((x) => x.findings.length)) {
    lines.push('', `## ${DOT[o.status]} ${o.orgName}`, '');
    for (const f of o.findings) {
      lines.push(
        `- **${f.severity === 'kritisk' ? 'Kritisk' : f.severity === 'varning' ? 'Varning' : 'Info'}, ${CATEGORY_LABEL[f.category].toLowerCase()}: ${f.title}.** ${f.detail} ${f.action}`,
      );
    }
  }
  lines.push(
    '',
    `Skapad ${r.generatedAt.slice(0, 16).replace('T', ' ')} UTC. Rapporten innehåller inga kunduppgifter, bara jobbnummer.`,
  );
  return lines.join('\n');
}
