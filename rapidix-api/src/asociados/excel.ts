import { Workbook } from 'exceljs';
import { Tabla } from './reportes';

/** Una tabla en `.xlsx`: el titulo, de que es, y las mismas celdas de la pantalla. */
export async function enExcel(titulo: string, de: string[], tabla: Tabla): Promise<Buffer> {
  const libro = new Workbook();
  const hoja = libro.addWorksheet(titulo);
  hoja.addRow([titulo]).font = { bold: true, size: 14 };
  for (const linea of de) hoja.addRow([linea]);
  hoja.addRow([]);
  hoja.addRow(tabla.columnas.map((c) => c.titulo)).font = { bold: true };
  hoja.addRows(tabla.filas);
  if (tabla.total) hoja.addRow(tabla.total).font = { bold: true };
  tabla.columnas.forEach((c, i) => {
    const columna = hoja.getColumn(i + 1);
    columna.width = c.formato === 'texto' ? 30 : Math.max(14, c.titulo.length + 2);
    if (c.formato === 'dinero') columna.numFmt = '"$"#,##0.00';
    if (c.formato === 'porcentaje') columna.numFmt = '0"%"';
  });
  return Buffer.from(await libro.xlsx.writeBuffer());
}
