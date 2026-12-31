/**
 * A project document's wire shape, for the public page and the lead's editor alike.
 *
 * The file is flattened on the way out. It's a real relation in the database, unlike
 * every image column here, but a reader of the API wants an id, a name and a size
 * rather than a nested object standing in for a table it'll never see.
 */
export const documentSelect = {
  id: true,
  title: true,
  description: true,
  authors: {
    orderBy: { position: 'asc' },
    select: { id: true, name: true },
  },
  uploadedAt: true,
  updatedAt: true,
  file: { select: { id: true, originalName: true, byteSize: true } },
} as const

export const wireDocument = (row: {
  id: string
  title: string
  description: string | null
  authors: { id: string; name: string }[]
  uploadedAt: Date
  updatedAt: Date
  file: { id: string; originalName: string; byteSize: number }
}) => ({
  id: row.id,
  title: row.title,
  description: row.description,
  authors: row.authors,
  // Kept as a display byline for existing readers of the public API.
  authorName: row.authors.map((author) => author.name).join(', '),
  uploadedAt: row.uploadedAt,
  updatedAt: row.updatedAt,
  fileId: row.file.id,
  fileName: row.file.originalName,
  fileSize: row.file.byteSize,
})
