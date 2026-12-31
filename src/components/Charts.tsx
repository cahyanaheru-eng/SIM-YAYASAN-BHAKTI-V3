import React from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler,
  type ChartOptions,
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import { formatRupiah } from '../lib/format';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler
);

function formatAxisCompact(value: number | string): string {
  const num = Number(value) || 0;
  if (Math.abs(num) >= 1_000_000_000) return `Rp ${(num / 1_000_000_000).toFixed(1)} M`;
  if (Math.abs(num) >= 1_000_000) return `Rp ${(num / 1_000_000).toFixed(0)} Jt`;
  if (Math.abs(num) >= 1_000) return `Rp ${(num / 1_000).toFixed(0)} Rb`;
  return `Rp ${num}`;
}

export interface MonthlyDatum {
  bulan: string;
  penerimaan: number;
  pengeluaran: number;
}

export function MonthlyFinanceChart({ rows }: { rows: MonthlyDatum[] }) {
  const data = {
    labels: rows.map((r) => r.bulan),
    datasets: [
      {
        label: 'Penerimaan',
        data: rows.map((r) => r.penerimaan),
        backgroundColor: '#3B449B',
        borderColor: '#2F3782',
        borderWidth: 1,
        borderRadius: 3,
      },
      {
        label: 'Pengeluaran',
        data: rows.map((r) => r.pengeluaran),
        backgroundColor: '#15803D',
        borderColor: '#166534',
        borderWidth: 1,
        borderRadius: 3,
      },
    ],
  };

  const options: ChartOptions<'bar'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top',
        align: 'end',
        labels: {
          boxWidth: 12,
          font: { size: 11, family: "'Public Sans', system-ui, sans-serif" },
        },
      },
      tooltip: {
        callbacks: {
          label: (ctx) => `${ctx.dataset.label}: ${formatRupiah(Number(ctx.parsed.y || 0))}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { font: { size: 11 } },
      },
      y: {
        beginAtZero: true,
        grid: { color: '#E2E8F0' },
        ticks: {
          font: { size: 11 },
          callback: (val) => formatAxisCompact(val),
        },
      },
    },
  };

  return (
    <div className="h-64 w-full">
      <Bar data={data} options={options} />
    </div>
  );
}

export interface CategoryDatum {
  kode_kategori: string;
  nama_kategori: string;
  anggaran: number;
  realisasi: number;
}

const DOUGHNUT_COLORS = ['#3B449B', '#15803D', '#EAB308', '#DC2626', '#0284C7', '#7C3AED', '#64748B'];

export function CategoryDistributionChart({ rows }: { rows: CategoryDatum[] }) {
  const positive = rows.filter((r) => r.realisasi > 0);
  const top = positive.slice(0, 6);
  const othersSum = positive.slice(6).reduce((acc, r) => acc + r.realisasi, 0);
  const items = othersSum > 0
    ? [...top, { kode_kategori: 'LAIN', nama_kategori: 'Kategori Lainnya', anggaran: 0, realisasi: othersSum }]
    : top;

  if (items.length === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-300 rounded bg-slate-50">
        Belum ada realisasi pengeluaran per kategori pada tahun anggaran ini.
      </div>
    );
  }

  const data = {
    labels: items.map((r) => `${r.kode_kategori} ${r.nama_kategori}`.slice(0, 28)),
    datasets: [
      {
        data: items.map((r) => r.realisasi),
        backgroundColor: items.map((_, i) => DOUGHNUT_COLORS[i % DOUGHNUT_COLORS.length]),
        borderColor: '#ffffff',
        borderWidth: 2,
      },
    ],
  };

  const options: ChartOptions<'doughnut'> = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: '56%',
    plugins: {
      legend: {
        position: 'right',
        labels: {
          boxWidth: 10,
          padding: 10,
          font: { size: 11, family: "'Public Sans', system-ui, sans-serif" },
        },
      },
      tooltip: {
        callbacks: {
          label: (ctx) => `${ctx.label}: ${formatRupiah(Number(ctx.parsed || 0))}`,
        },
      },
    },
  };

  return (
    <div className="h-56 w-full">
      <Doughnut data={data} options={options} />
    </div>
  );
}

export interface LembagaChartDatum {
  lembaga: string;
  kode: string;
  anggaran: number;
  danaDiterima: number;
  realisasi: number;
  progresSpjPersen: number;
}

export function YayasanComparisonChart({ rows }: { rows: LembagaChartDatum[] }) {
  const data = {
    labels: rows.map((r) => r.lembaga),
    datasets: [
      {
        label: 'Pagu Anggaran',
        data: rows.map((r) => r.anggaran),
        backgroundColor: '#3B449B',
        borderRadius: 3,
      },
      {
        label: 'Dana Diterima',
        data: rows.map((r) => r.danaDiterima),
        backgroundColor: '#0284C7',
        borderRadius: 3,
      },
      {
        label: 'Realisasi Belanja',
        data: rows.map((r) => r.realisasi),
        backgroundColor: '#15803D',
        borderRadius: 3,
      },
    ],
  };

  const options: ChartOptions<'bar'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top',
        align: 'end',
        labels: {
          boxWidth: 12,
          font: { size: 11, family: "'Public Sans', system-ui, sans-serif" },
        },
      },
      tooltip: {
        callbacks: {
          label: (ctx) => `${ctx.dataset.label}: ${formatRupiah(Number(ctx.parsed.y || 0))}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { font: { size: 11 } },
      },
      y: {
        beginAtZero: true,
        grid: { color: '#E2E8F0' },
        ticks: {
          font: { size: 11 },
          callback: (val) => formatAxisCompact(val),
        },
      },
    },
  };

  return (
    <div className="h-72 w-full">
      <Bar data={data} options={options} />
    </div>
  );
}

export function YayasanSpjProgressChart({ rows }: { rows: LembagaChartDatum[] }) {
  const data = {
    labels: rows.map((r) => `${r.lembaga} (${r.kode})`),
    datasets: [
      {
        label: 'Progres SPJ (%)',
        data: rows.map((r) => Math.min(100, Math.max(0, Number(r.progresSpjPersen || 0)))),
        backgroundColor: rows.map((r) =>
          r.progresSpjPersen >= 100 ? '#15803D' : r.progresSpjPersen >= 50 ? '#3B449B' : '#EAB308'
        ),
        borderRadius: 3,
      },
    ],
  };

  const options: ChartOptions<'bar'> = {
    indexAxis: 'y',
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx) => `Progres SPJ: ${Number(ctx.parsed.x || 0).toFixed(1)}%`,
        },
      },
    },
    scales: {
      x: {
        min: 0,
        max: 100,
        grid: { color: '#E2E8F0' },
        ticks: {
          font: { size: 11 },
          callback: (val) => `${val}%`,
        },
      },
      y: {
        grid: { display: false },
        ticks: { font: { size: 11 } },
      },
    },
  };

  return (
    <div className="h-72 w-full">
      <Bar data={data} options={options} />
    </div>
  );
}
