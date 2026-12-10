import * as reports from '../services/reportService.js';

export function occupancy(req, res) {
  res.json(reports.occupancyReport(req.query));
}

export function income(req, res) {
  res.json(reports.incomeReport(req.query));
}

export async function incomeCsv(req, res) {
  const { filename, csv } = await reports.incomeCsv(req.query);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
}
