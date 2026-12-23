"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import type { FindingItem, ScoreSummary, TableProfile } from "@/lib/api/types";
import { useTheme } from "@/components/theme-provider";

function useChartPalette() {
  const { theme } = useTheme();
  return useMemo(
    () =>
      theme === "dark"
        ? {
            text: "#9ba4b2",
            textStrong: "#f1f3f5",
            muted: "#657082",
            splitLine: "rgba(255,255,255,0.06)",
            tooltipBg: "#181e2a",
            tooltipBorder: "rgba(255,255,255,0.14)",
            accent: "#2dd4bf",
            accentDim: "#14b8a6",
            healthy: "#34d399",
            warning: "#fbbf24",
            critical: "#f87171",
            info: "#60a5fa",
            neutral: "#334155",
            heatEmpty: "#141923",
          }
        : {
            text: "#475569",
            textStrong: "#0f172a",
            muted: "#64748b",
            splitLine: "rgba(15,23,42,0.07)",
            tooltipBg: "#ffffff",
            tooltipBorder: "rgba(15,23,42,0.14)",
            accent: "#0d9488",
            accentDim: "#0f766e",
            healthy: "#059669",
            warning: "#d97706",
            critical: "#dc2626",
            info: "#2563eb",
            neutral: "#cbd5e1",
            heatEmpty: "#f1f5f9",
          },
    [theme]
  );
}

export function DimensionChart({ summary }: { summary: ScoreSummary }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const p = useChartPalette();

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    const dims = ["completeness", "validity", "uniqueness"].map((k) => summary.dimensions[k]);
    const labels = ["Completeness", "Validity", "Uniqueness"];
    const values = dims.map((d) => (d && d.status === "assessed" ? d.percent ?? 0 : 0));

    chart.setOption({
      animationDuration: 450,
      animationEasing: "cubicOut",
      grid: { left: 12, right: 56, top: 10, bottom: 24, containLabel: true },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "none" },
        backgroundColor: p.tooltipBg,
        borderColor: p.tooltipBorder,
        textStyle: { color: p.textStrong, fontSize: 12 },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const idx = params[0]?.dataIndex ?? 0;
          const d = dims[idx];
          if (!d || d.status === "not_assessed") return `${labels[idx]}: Not assessed`;
          return `<strong>${labels[idx]}</strong><br/>${d.percent?.toFixed(1)}% (${d.passed}/${d.eligible} checks)<br/><span style="color:${p.muted};font-size:11px">${d.definition}</span>`;
        },
      },
      xAxis: {
        type: "value",
        min: 0,
        max: 100,
        axisLabel: { color: p.muted, fontSize: 11, formatter: "{value}%" },
        splitLine: { lineStyle: { color: p.splitLine } },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: labels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: p.textStrong, fontSize: 12, fontWeight: 500 },
      },
      series: [
        {
          type: "bar",
          barWidth: 14,
          showBackground: true,
          backgroundStyle: { color: p.splitLine, borderRadius: [0, 4, 4, 0] },
          data: values.map((v, i) => ({
            value: v,
            itemStyle: {
              borderRadius: [0, 4, 4, 0],
              color:
                dims[i]?.status === "not_assessed"
                  ? p.neutral
                  : v >= 95
                  ? p.healthy
                  : v >= 85
                  ? p.accent
                  : p.warning,
            },
          })),
          label: {
            show: true,
            position: "right",
            fontSize: 11,
            fontFamily: "monospace",
            color: p.text,
            formatter: (param: { dataIndex: number }) => {
              const d = dims[param.dataIndex];
              if (!d || d.status === "not_assessed") return "N/A";
              return `${d.passed}/${d.eligible}`;
            },
          },
        },
      ],
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [summary, p]);

  return <div ref={ref} className="h-36 w-full" aria-label="Quality dimension bar chart" />;
}

export function CompletenessHeatmap({ profile }: { profile: TableProfile }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const p = useChartPalette();

  useEffect(() => {
    if (!ref.current || profile.columns.length === 0) return;
    const chart = echarts.init(ref.current);
    const cols = profile.columns.slice(0, 16);
    const colNames = cols.map((c) => c.name);
    const rows = ["Missing %", "Present %", "Distinct %"];

    const data: [number, number, number][] = [];
    cols.forEach((c, ci) => {
      const total = Math.max(1, c.present_count + c.missing_count);
      const missingPct = Number(((c.missing_count / total) * 100).toFixed(1));
      const presentPct = Number(((c.present_count / total) * 100).toFixed(1));
      const distinctPct =
        c.present_count > 0 ? Number(((c.distinct_count / c.present_count) * 100).toFixed(1)) : 0;
      data.push([ci, 0, missingPct]);
      data.push([ci, 1, presentPct]);
      data.push([ci, 2, distinctPct]);
    });

    chart.setOption({
      animationDuration: 450,
      grid: { left: 76, right: 16, top: 10, bottom: 44 },
      tooltip: {
        position: "top",
        backgroundColor: p.tooltipBg,
        borderColor: p.tooltipBorder,
        textStyle: { color: p.textStrong, fontSize: 12 },
        formatter: (param: { value: [number, number, number] }) => {
          const [ci, ri, val] = param.value;
          const col = cols[ci];
          return `<strong>${col.name}</strong> · ${rows[ri]}<br/><span style="font-family:monospace">${val}%</span> (${col.present_count} present, ${col.missing_count} missing, ${col.distinct_count} distinct)`;
        },
      },
      xAxis: {
        type: "category",
        data: colNames,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: p.text,
          fontSize: 11,
          fontFamily: "monospace",
          interval: 0,
          rotate: colNames.length > 6 ? 25 : 0,
        },
      },
      yAxis: {
        type: "category",
        data: rows,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: p.muted, fontSize: 11 },
      },
      series: [
        {
          type: "heatmap",
          data: data.map(([ci, ri, val]) => {
            let color = p.heatEmpty;
            if (ri === 0) {
              // Missing %: 0 is clean neutral, >0 highlights amber/rose
              color =
                val === 0
                  ? p.heatEmpty
                  : val >= 20
                  ? "rgba(248,113,113,0.65)"
                  : "rgba(251,191,36,0.55)";
            } else if (ri === 1) {
              // Present %
              color =
                val === 100
                  ? "rgba(45,212,191,0.38)"
                  : val >= 85
                  ? "rgba(45,212,191,0.22)"
                  : "rgba(251,191,36,0.32)";
            } else {
              // Distinct %
              const alpha = Math.max(0.1, Math.min(0.45, (val / 100) * 0.42));
              color = `rgba(96,165,250,${alpha.toFixed(2)})`;
            }
            return {
              value: [ci, ri, val],
              itemStyle: {
                color,
                borderColor: p.tooltipBg,
                borderWidth: 2,
                borderRadius: 4,
              },
            };
          }),
          label: {
            show: true,
            fontSize: 10,
            fontFamily: "monospace",
            color: p.textStrong,
            formatter: (param: { value: [number, number, number] }) => `${param.value[2]}%`,
          },
        },
      ],
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [profile, p]);

  return (
    <div ref={ref} className="h-44 w-full" aria-label="Column completeness and missing value heatmap" />
  );
}

export function DistributionChart({ profile }: { profile: TableProfile }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const p = useChartPalette();
  const [selectedCol, setSelectedCol] = useState<string>(() => {
    const preferred =
      profile.columns.find((c) => c.candidate_type === "category" || c.name === "status") ||
      profile.columns[0];
    return preferred?.name || "";
  });

  useEffect(() => {
    if (!profile.columns.some((c) => c.name === selectedCol) && profile.columns[0]) {
      setSelectedCol(profile.columns[0].name);
    }
  }, [profile, selectedCol]);

  const col = profile.columns.find((c) => c.name === selectedCol) || profile.columns[0];

  useEffect(() => {
    if (!ref.current || !col) return;
    const chart = echarts.init(ref.current);

    if (col.numeric_stats && col.numeric_stats.min && col.numeric_stats.max) {
      const ns = col.numeric_stats;
      const statsLabels = ["Min", "Q1", "Median", "Q3", "Max"];
      const statsVals = [ns.min, ns.q1, ns.median, ns.q3, ns.max].map((v) => Number(v || 0));
      chart.setOption({
        animationDuration: 400,
        grid: { left: 54, right: 20, top: 14, bottom: 26 },
        tooltip: {
          trigger: "axis",
          backgroundColor: p.tooltipBg,
          borderColor: p.tooltipBorder,
          textStyle: { color: p.textStrong, fontSize: 12 },
        },
        xAxis: {
          type: "category",
          data: statsLabels,
          axisLine: { lineStyle: { color: p.splitLine } },
          axisLabel: { color: p.text, fontSize: 11 },
        },
        yAxis: {
          type: "log",
          min: Math.max(0.1, Math.min(...statsVals.filter((v) => v > 0), 1) * 0.5),
          axisLabel: { color: p.muted, fontSize: 10 },
          splitLine: { lineStyle: { color: p.splitLine } },
        },
        series: [
          {
            type: "bar",
            barWidth: 24,
            data: statsVals.map((v, idx) => ({
              value: Math.max(v, 0.1),
              itemStyle: {
                color: idx === 4 && statsVals[4] > statsVals[3] * 5 ? p.warning : p.accent,
                borderRadius: [4, 4, 0, 0],
              },
            })),
          },
        ],
      });
    } else {
      const cats = col.top_categories.slice(0, 8);
      chart.setOption({
        animationDuration: 400,
        grid: { left: 12, right: 32, top: 8, bottom: 20, containLabel: true },
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "none" },
          backgroundColor: p.tooltipBg,
          borderColor: p.tooltipBorder,
          textStyle: { color: p.textStrong, fontSize: 12 },
        },
        xAxis: {
          type: "value",
          minInterval: 1,
          axisLabel: { color: p.muted, fontSize: 10 },
          splitLine: { lineStyle: { color: p.splitLine } },
        },
        yAxis: {
          type: "category",
          inverse: true,
          data: cats.map((c) => c.value.replace(/ /g, "·")),
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: p.textStrong, fontSize: 11, fontFamily: "monospace" },
        },
        series: [
          {
            type: "bar",
            barWidth: 12,
            data: cats.map((c) => ({
              value: c.count,
              itemStyle: {
                color: c.value !== c.value.trim() ? p.warning : p.accent,
                borderRadius: [0, 4, 4, 0],
              },
            })),
            label: {
              show: true,
              position: "right",
              fontSize: 10,
              fontFamily: "monospace",
              color: p.text,
            },
          },
        ],
      });
    }

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [col, p]);

  if (!col) return null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <select
            aria-label="Select column distribution"
            value={col.name}
            onChange={(e) => setSelectedCol(e.target.value)}
            className="rounded-md border border-line-strong bg-canvas px-2.5 py-1 font-mono text-xs text-ink-primary focus:border-brand focus:outline-none"
          >
            {profile.columns.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} ({c.candidate_type})
              </option>
            ))}
          </select>
          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
            {col.distinct_count} distinct · {col.missing_count} missing
          </span>
        </div>
        {col.numeric_stats && (
          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
            log scale · {col.numeric_stats.parse_failures} parse fail
          </span>
        )}
      </div>
      <div ref={ref} className="h-44 w-full" aria-label={`Distribution chart for ${col.name}`} />
    </div>
  );
}

export function IssueBreakdownChart({ findings }: { findings: FindingItem[] }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const p = useChartPalette();

  useEffect(() => {
    if (!ref.current || findings.length === 0) return;
    const chart = echarts.init(ref.current);
    const items = findings.slice(0, 8);

    chart.setOption({
      animationDuration: 400,
      grid: { left: 12, right: 36, top: 8, bottom: 20, containLabel: true },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "none" },
        backgroundColor: p.tooltipBg,
        borderColor: p.tooltipBorder,
        textStyle: { color: p.textStrong, fontSize: 12 },
      },
      xAxis: {
        type: "value",
        minInterval: 1,
        axisLabel: { color: p.muted, fontSize: 10 },
        splitLine: { lineStyle: { color: p.splitLine } },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: items.map((f) => (f.column ? `${f.column} · ${f.code}` : f.code)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: p.textStrong, fontSize: 11, fontFamily: "monospace" },
      },
      series: [
        {
          type: "bar",
          barWidth: 12,
          data: items.map((f) => ({
            value: f.affected_count,
            itemStyle: {
              color: f.severity === "error" ? p.critical : p.warning,
              borderRadius: [0, 4, 4, 0],
            },
          })),
          label: {
            show: true,
            position: "right",
            fontSize: 10,
            fontFamily: "monospace",
            color: p.text,
          },
        },
      ],
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [findings, p]);

  if (findings.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center text-xs text-emerald-400">
        No open findings in this scan.
      </div>
    );
  }

  return <div ref={ref} className="h-36 w-full" aria-label="Issue severity breakdown chart" />;
}
