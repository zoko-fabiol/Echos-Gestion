import { 
  Document, 
  Packer, 
  Paragraph, 
  Table, 
  TableCell, 
  TableRow, 
  TextRun, 
  WidthType, 
  AlignmentType,
  ShadingType
} from 'docx';
import { RhEmployee } from '../types/database';

export interface DocxColumn {
  header: string;
  key: string;
}

export interface DocxExportOptions {
  title: string;
  subtitle?: string;
  columns: DocxColumn[];
  data: Record<string, any>[];
  filename: string;
}

/**
 * Générateur universel de documents Microsoft Word (.docx)
 * Crée des fichiers OpenXML Word réels (.docx) 100% natifs et valides
 * éliminant totalement les messages d'avertissement de récupération Word.
 */
export async function generateAndDownloadDOCX({
  title,
  subtitle,
  columns,
  data,
  filename
}: DocxExportOptions): Promise<void> {
  const currentDateStr = new Date().toLocaleDateString('fr-FR');
  const currentTimeStr = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  // 1. En-tête du document
  const headerParagraphs = [
    new Paragraph({
      children: [
        new TextRun({
          text: 'Echos De Chez Moi',
          bold: true,
          size: 32, // 16pt
          color: '14522D',
          font: 'Calibri'
        })
      ]
    }),
    new Paragraph({
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: `${title} ${subtitle ? '— ' + subtitle : ''}`,
          size: 22, // 11pt
          color: '475569',
          font: 'Calibri'
        })
      ]
    }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `Généré le ${currentDateStr} à ${currentTimeStr}`,
          size: 18, // 9pt
          italics: true,
          color: '64748B',
          font: 'Calibri'
        })
      ]
    })
  ];

  // 2. Ligne d'en-tête du tableau
  const headerRow = new TableRow({
    tableHeader: true,
    children: columns.map(col => new TableCell({
      shading: {
        fill: '14522D',
        type: ShadingType.CLEAR
      },
      margins: { top: 120, bottom: 120, left: 120, right: 120 },
      children: [
        new Paragraph({
          children: [
            new TextRun({
              text: col.header,
              bold: true,
              color: 'FFFFFF',
              size: 20, // 10pt
              font: 'Calibri'
            })
          ]
        })
      ]
    }))
  });

  // 3. Lignes de données du tableau
  const dataRows = data.map((row, idx) => {
    const bgColor = idx % 2 === 0 ? 'FFFFFF' : 'F8FAFC';
    return new TableRow({
      children: columns.map(col => {
        const val = row[col.key] !== undefined && row[col.key] !== null ? String(row[col.key]) : '';
        return new TableCell({
          shading: {
            fill: bgColor,
            type: ShadingType.CLEAR
          },
          margins: { top: 100, bottom: 100, left: 120, right: 120 },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: val,
                  size: 19, // 9.5pt
                  font: 'Calibri',
                  color: '1E293B'
                })
              ]
            })
          ]
        });
      })
    });
  });

  // 4. Tableau global
  const docxTable = new Table({
    width: {
      size: 100,
      type: WidthType.PERCENTAGE
    },
    rows: [headerRow, ...dataRows]
  });

  // 5. Pied de page
  const footerParagraph = new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 300 },
    children: [
      new TextRun({
        text: 'Document officiel généré par Echo Gestion v2.0 — Confidentiel & Interne',
        size: 17, // 8.5pt
        color: '94A3B8',
        italics: true,
        font: 'Calibri'
      })
    ]
  });

  // 6. Assemblage du Document OpenXML
  const doc = new Document({
    sections: [
      {
        properties: {},
        children: [
          ...headerParagraphs,
          docxTable,
          footerParagraph
        ]
      }
    ]
  });

  // 7. Génération et Téléchargement du Blob .docx
  const rawBlob = await Packer.toBlob(doc);
  const blob = new Blob([rawBlob], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.docx') ? filename : `${filename}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Exporte le personnel au format Word (.docx)
 */
export async function exportPersonnelDOCX(employees: RhEmployee[], options?: { exportColumns?: string[]; customColumns?: string[]; filters?: { site?: string; type?: string } }): Promise<void> {
  const filtered = employees.filter(emp => {
    if (options?.filters?.site && options.filters.site !== 'all' && emp.site !== options.filters.site) return false;
    if (options?.filters?.type && options.filters.type !== 'all' && emp.type !== options.filters.type) return false;
    return true;
  });

  const selCols = options?.exportColumns || ['nomComplet', 'type', 'statut', 'site', 'contact', 'salaire'];
  const customCols = options?.customColumns || [];

  const columns: DocxColumn[] = [];

  if (selCols.includes('nomComplet')) columns.push({ header: 'Nom & Prénom', key: 'nomComplet' });
  if (selCols.includes('type')) columns.push({ header: 'Contrat / Type', key: 'typeLabel' });
  if (selCols.includes('statut')) columns.push({ header: 'Statut', key: 'statutLabel' });
  if (selCols.includes('site')) columns.push({ header: 'Site', key: 'site' });
  if (selCols.includes('contact')) columns.push({ header: 'Contact', key: 'contact' });
  if (selCols.includes('salaire')) columns.push({ header: 'Salaire Base (FCFA)', key: 'salaireFormatted' });

  customCols.forEach(colName => {
    columns.push({ header: colName, key: `custom_${colName}` });
  });

  const data = filtered.map(emp => {
    const row: Record<string, any> = {
      nomComplet: `${emp.nom} ${emp.prenom}`.trim(),
      typeLabel: emp.type === 'permanent' ? 'Permanent' : 'Temporaire',
      statutLabel: emp.statut === 'actif' ? 'Actif' : 'Licencié / Fin contrat',
      site: emp.site || 'Toutes',
      contact: emp.contact || '-',
      salaireFormatted: (emp.salaireBase || 0).toLocaleString('fr-FR')
    };

    customCols.forEach(colName => {
      row[`custom_${colName}`] = ''; // Colonne vide
    });

    return row;
  });

  await generateAndDownloadDOCX({
    title: 'Registre du Personnel',
    subtitle: `${filtered.length} employé(s)`,
    columns,
    data,
    filename: `Registre_Personnel_${new Date().toISOString().split('T')[0]}`
  });
}
