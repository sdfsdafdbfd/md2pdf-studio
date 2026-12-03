'use strict'

const { PDFDocument } = require('pdf-lib')

async function mergePdfs (buffers, meta = {}) {
  const out = await PDFDocument.create()
  for (const buffer of buffers) {
    if (!buffer) continue
    const src = await PDFDocument.load(buffer)
    const pages = await out.copyPages(src, src.getPageIndices())
    for (const page of pages) out.addPage(page)
  }
  if (meta.title) out.setTitle(String(meta.title))
  if (meta.author) out.setAuthor(String(meta.author))
  out.setProducer('MD2PDF Studio')
  out.setCreator('MD2PDF Studio')
  out.setCreationDate(new Date())
  return Buffer.from(await out.save())
}

async function countPages (buffer) {
  const doc = await PDFDocument.load(buffer)
  return doc.getPageCount()
}

module.exports = { mergePdfs, countPages }
