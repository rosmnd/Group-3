const PDFDocument = require('pdfkit');

// Streams an incident/integrity report PDF into `res`.
function incidentPdf(res, exam, attempts) {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Incident report - ${exam.title}`, Producer: 'ATLAS' } });
  doc.pipe(res);
  doc.fontSize(18).text('ATLAS Incident & Integrity Report');
  doc.fontSize(11).fillColor('#444').text(`Exam: ${exam.title}`).text(`Generated: ${new Date().toISOString()}`).fillColor('black').moveDown();

  if (!attempts.length) doc.text('No attempts recorded.');
  attempts.forEach((a, i) => {
    if (i > 0 && doc.y > 650) doc.addPage();
    doc.moveDown(0.5).fontSize(13).text(`${a.full_name} (${a.student_no})`, { underline: true });
    doc.fontSize(9).fillColor('#333')
      .text(`Status: ${a.status}   Suspicion score: ${a.suspicion}   Tab switches: ${a.tab_switches}   Score: ${a.score ?? '-'} / ${a.max_score ?? '-'}`)
      .text(`IP: ${a.ip || '-'}   Started: ${a.started_at ? new Date(a.started_at).toISOString() : '-'}   Submitted: ${a.submitted_at ? new Date(a.submitted_at).toISOString() : '-'}`)
      .text(`Browser: ${a.user_agent || '-'}`, { width: 515 }).fillColor('black').moveDown(0.3);
    if (!a.events.length) doc.fontSize(9).text('No behavioral events recorded.');
    for (const e of a.events) {
      if (doc.y > 780) doc.addPage();
      const d = e.detail && Object.keys(e.detail).length ? ` ${JSON.stringify(e.detail)}` : '';
      doc.fontSize(8.5).text(`${new Date(e.created_at).toISOString()}  [${String(e.severity).toUpperCase()}]  ${e.type}  (+${e.weight})${d}`, { width: 515 });
    }
    doc.moveDown(0.5);
  });
  doc.end();
}

module.exports = { incidentPdf };
