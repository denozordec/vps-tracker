import { downloadTextFile } from './format'

type CsvRow = Record<string, string | number>

export function financeCsv(rows: CsvRow[], header = true) {
  if (!rows.length) return ''
  const columns = Object.keys(rows[0])
  const cell = (value: string | number) => {
    if (typeof value === 'number') return Number.isFinite(value) ? String(value).replace('.', ',') : ''
    const safe = /^(?:[\t\r\n]|\s*[=+@-])/.test(value) ? "'" + value : value
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  return (header ? '\uFEFF' + columns.map(cell).join(';') : '') + '\r\n' + rows.map(row =>
    columns.map(key => cell(row[key] ?? '')).join(';'),
  ).join('\r\n')
}

export function downloadFinanceCsv(filename: string, rows: CsvRow[]) {
  if (rows.length) downloadTextFile(filename, financeCsv(rows))
}
