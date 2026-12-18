"use client";

import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import type { ScoreSummary } from "@/lib/api/types";

export function DimensionChart({ summary }: { summary: ScoreSummary }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    const dims = ["completeness", "validity", "uniqueness"].map((k) => summary.dimensions[k]);
    const labels = ["Completeness", "Validity", "Uniqueness"];
    const values = dims.map((d) => (d && d.status === "assessed" ? d.percent ?? 0 : 0));

    chart.setOption({
      grid: { left: 105, right: 48, top: 14, bottom: 24 },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "none" },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const idx = params[0]?.dataIndex ?? 0;
          const d = dims[idx];
          if (!d || d.status === "not_assessed") return `${labels[idx]}: Not assessed`;
          return `${labels[idx]}: ${d.percent?.toFixed(1)}% (${d.passed}/${d.eligible})`;
        },
      },
      xAxis: {
        type: "value",
        min: 0,
        max: 100,
        axisLabel: { color: "#64748b", fontSize: 11, formatter: "{value}%" },
        splitLine: { lineStyle: { color: "#f1f5f9" } },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: labels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#334155", fontSize: 12, fontWeight: 500 },
      },
      series: [
        {
          type: "bar",
          barWidth: 16,
          data: values.map((v, i) => ({
            value: v,
            itemStyle: {
              borderRadius: [0, 4, 4, 0],
              color:
                dims[i]?.status === "not_assessed"
                  ? "#cbd5e1"
                  : v >= 95
                  ? "#0d9488"
                  : v >= 85
                  ? "#0f766e"
                  : "#d97706",
            },
          })),
          label: {
            show: true,
            position: "right",
            fontSize: 11,
            color: "#334155",
            formatter: (p: { dataIndex: number }) => {
              const d = dims[p.dataIndex];
              if (!d || d.status === "not_assessed") return "N/A";
              return `${d.passed}/${d.eligible}`;
            },
          },
        },
      ],
    });

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.dispose();
    };
  }, [summary]);

  return <div ref={ref} className="h-36 w-full" aria-label="Quality dimension bar chart" />;
}
