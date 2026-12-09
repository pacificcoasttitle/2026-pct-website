import { resourceAnchor } from "@/lib/resource-anchor"
import {
  booklets, cityTransferTax, documentsFlyerHref, flyers, formCategories,
  glossaryTerms, recordingFees, resourceCategories, type Resource,
} from "@/data/resources"

function normalize(text: string) {
  return text.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f'’]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\bquit claim\b/g, "quitclaim")
    .replace(/\bpcor\b/g, "preliminary change of ownership report")
    .replace(/\bpoa\b/g, "power of attorney")
    .replace(/\bprop(?:osition)?\s*19\b/g, "prop 19")
}

function document(title: string, description: string, href: string): Resource {
  return { title, description, href, isExternal: true, downloadable: true }
}

const documents = [
  ...formCategories.flatMap(group => group.forms.map(form => document(
    form.name, `Blank form · ${group.name} · PDF`,
    `https://documents.pct.com/industry-documents/blank-forms/${form.file}`,
  ))),
  ...Object.entries(flyers).flatMap(([topic, files]) => files.map(file => document(
    file.name, `Informational flyer · ${topic === "propertyTax" ? "Property tax" : topic} · PDF`, documentsFlyerHref(file.file),
  ))),
  ...booklets.flatMap(book => book.downloads.map(download => document(
    `${book.title} · ${download.label}`, `Booklet · ${book.description}`, download.href,
  ))),
]

const references: Resource[] = [
  ...glossaryTerms.map(({term, definition}) => ({
    title: term, description: `Glossary · ${definition}`, href: `/resources/glossary#${resourceAnchor(term)}`, isExternal: false,
  })),
  ...recordingFees.map(({county}) => ({
    title: `${county} County recording fees`, description: "County recorder fee table", href: `/resources/recording-fees#${resourceAnchor(county)}`, isExternal: false,
  })),
  ...cityTransferTax.map(({city, county}) => ({
    title: `${city} transfer tax`, description: `City transfer tax · ${county} County`, href: `/resources/transfer-tax#${resourceAnchor(city + "-" + county)}`, isExternal: false,
  })),
]

const index = resourceCategories.flatMap(category => {
  const extra = category.id === "forms" ? documents : category.id === "fees" ? references : []
  return [...category.items, ...extra].map(item => ({
    item, category: category.id, title: normalize(item.title),
    words: normalize([item.title, item.description, category.title].join(" ")).split(" "),
  }))
})

export function searchResourceCatalog(query: string, filter: string | null) {
  const phrase = normalize(query)
  const tokens = phrase.split(" ").filter(Boolean)
  if (!tokens.length) return []
  const matches = index.flatMap(entry => {
    if (filter && entry.category !== filter) return []
    if (!tokens.every(token => entry.words.some(word => word.startsWith(token)))) return []
    const titleWords = entry.title.split(" ")
    const score = (entry.title === phrase ? 100 : 0) + (entry.title.includes(phrase) ? 20 : 0)
      + tokens.filter(token => titleWords.some(word => word.startsWith(token))).length
    return [{...entry, score}]
  }).sort((a,b) => b.score - a.score)
  const categories = [...new Set(matches.map(match => match.category))]
  return categories.map(id => ({
    ...resourceCategories.find(category => category.id === id)!,
    items: matches.filter(match => match.category === id).map(match => match.item),
  }))
}
