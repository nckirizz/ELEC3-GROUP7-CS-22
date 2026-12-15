// The small Excel writer: column letters, Excel dates, CRC-32, and a ZIP we
// can open again to find the sheets, column widths and values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { buildXlsx, excelDate, colName, crc32 } from '../src/utils/xlsx.js';

/** Reads every file out of a ZIP buffer (enough for our own files). */
function unzip(buffer) {
  const files = {};
  let i = 0;
  while (buffer.readUInt32LE(i) === 0x04034b50) {
    const size = buffer.readUInt32LE(i + 18);
    const nameLength = buffer.readUInt16LE(i + 26);
    const extra = buffer.readUInt16LE(i + 28);
    const name = buffer.subarray(i + 30, i + 30 + nameLength).toString();
    const start = i + 30 + nameLength + extra;
    files[name] = zlib.inflateRawSync(buffer.subarray(start, start + size)).toString();
    i = start + size;
  }
  return files;
}

test('column letters: A, Z, AA, AZ', () => {
  assert.deepEqual([1, 26, 27, 52].map(colName), ['A', 'Z', 'AA', 'AZ']);
});

test('dates become Excel day numbers (boundary: Jan 1 1900 is day 2)', () => {
  assert.equal(excelDate('2026-12-11'), 46367);
  assert.equal(excelDate('1900-01-01'), 2);
  assert.equal(excelDate('2026-12-11 12:00:00'), 46367.5);
  assert.equal(excelDate('not a date'), null);
});

test('CRC-32 matches the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('workbook has the sheets, widths, peso and date styles, and a total row', () => {
  const buffer = buildXlsx([{
    name: 'Payments',
    title: 'Payments received',
    columns: [{ header: 'Date', width: 16, type: 'date' }, { header: 'Guest', width: 24, type: 'text' }, { header: 'Amount', width: 15, type: 'peso' }],
    rows: [['2026-12-11', 'Ana <Reyes> & Co', 1080]],
    total: ['Total', '', 1080],
  }, { name: 'Per/month?', columns: [{ header: 'Month' }], rows: [] }]);
  const files = unzip(buffer);
  assert.ok(files['xl/workbook.xml'].includes('name="Payments"'));
  assert.ok(files['xl/workbook.xml'].includes('name="Per month "'), 'characters Excel forbids in sheet names are replaced');
  const sheet = files['xl/worksheets/sheet1.xml'];
  assert.ok(sheet.includes('<col min="1" max="1" width="16" customWidth="1"/>'));
  assert.ok(sheet.includes('<c r="A5" s="5"><v>46367</v></c>'), 'a real date with the date style');
  assert.ok(sheet.includes('Ana &lt;Reyes&gt; &amp; Co'), 'text is escaped');
  assert.ok(sheet.includes('<c r="C6" s="9"><v>1080</v></c>'), 'bold peso total');
  assert.ok(sheet.includes('state="frozen"'), 'header row stays visible when scrolling');
  assert.ok(files['xl/styles.xml'].includes('&quot;₱&quot;#,##0.00'));
});
