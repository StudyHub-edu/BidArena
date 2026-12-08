export interface CommonsPhoto {
  imageUrl: string
  sourceUrl: string
  artist: string
  license: string
}

type CommonsMetadata = Record<string, { value?: string }>

interface CommonsPage {
  title?: string
  imageinfo?: Array<{
    thumburl?: string
    descriptionurl?: string
    width?: number
    height?: number
    extmetadata?: CommonsMetadata
  }>
}

const photoRequests = new Map<string, Promise<CommonsPhoto | null>>()

function getMetadataValue(metadata: CommonsMetadata | undefined, key: string): string {
  return metadata?.[key]?.value?.replace(/<[^>]*>/g, '').trim() ?? ''
}

export function findCommonsPhoto(playerName: string, searchName: string): Promise<CommonsPhoto | null> {
  const cacheKey = `${playerName}\u0000${searchName}`
  const cached = photoRequests.get(cacheKey)
  if (cached) return cached

  const request = (async () => {
    try {
      const candidates = [...new Set([playerName, ...searchName.split(/[;,|]/)].map(value => value.trim()).filter(Boolean))].slice(0, 2)
      for (const candidate of candidates) {
        const expectedName = candidate.toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
        for (const search of [`${candidate} portrait photo`, `${candidate} headshot`, `${candidate} tight crop`]) {
          const params = new URLSearchParams({
            action: 'query',
            generator: 'search',
            gsrsearch: search,
            gsrnamespace: '6',
            gsrlimit: '10',
            prop: 'imageinfo',
            iiprop: 'url|extmetadata|size',
            iiurlwidth: '240',
            format: 'json',
            origin: '*',
          })
          const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`)
          if (!response.ok) {
            console.warn(`Wikimedia Commons portrait lookup failed for ${playerName} (HTTP ${response.status}).`)
            continue
          }
          const result = await response.json() as { query?: { pages?: Record<string, CommonsPage> } }
          for (const page of Object.values(result.query?.pages ?? {})) {
            const title = page.title?.replace(/^File:/i, '').toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() ?? ''
            if (!title.includes(expectedName) || !/\b(portrait|headshot|tight crop)\b/.test(title)) continue
            const image = page.imageinfo?.[0]
            const metadata = image?.extmetadata
            const description = getMetadataValue(metadata, 'ImageDescription').toLocaleLowerCase()
            const license = getMetadataValue(metadata, 'LicenseShortName')
            const licenseUrl = getMetadataValue(metadata, 'LicenseUrl')
            const artist = getMetadataValue(metadata, 'Artist')
            const restrictions = getMetadataValue(metadata, 'Restrictions').toLocaleLowerCase()
            if (/\b(art|artwork|drawing|painting|illustration|cartoon|logo)\b/.test(`${title} ${description}`)) continue
            if (!image?.thumburl || !image.descriptionurl || !image.height || !image.width || image.width > image.height * 1.1 || !license || !licenseUrl || !artist || restrictions.includes('personality')) continue
            return { imageUrl: image.thumburl, sourceUrl: image.descriptionurl, artist, license }
          }
        }
      }
      return null
    } catch (error) {
      console.warn(`Wikimedia Commons portrait lookup failed for ${playerName}.`, error)
      return null
    }
  })()
  photoRequests.set(cacheKey, request)
  return request
}
