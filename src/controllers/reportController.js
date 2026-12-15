import * as reports from '../services/reportService.js';

export function occupancy(req, res) {
  res.json(reports.occupancyReport(req.query));
}

export function income(req, res) {
  res.json(reports.incomeReport(req.query));
}

export function monthly(req, res) {
  res.json(reports.monthlyIncome(req.query));
}

export async function incomeCsv(req, res) {
  const { filename, csv } = await reports.incomeCsv(req.query);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
}

export function incomeXlsx(req, res) {
  const { filename, buffer } = reports.incomeXlsx(req.query);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buffer);
}
