import { CurrencyCode, MediaType } from '@/types/tracker';

export interface ParsedEbayCDItem {
  rawTitle: string;
  artist: string;
  albumTitle: string;
  mediaType?: MediaType;
  discCount: number;
  unitPrice?: number;
  quantity?: number;
  currency?: CurrencyCode;
  shippingPrice?: number;
  releaseYear?: string;
  coverUrl?: string;
  ebayListingUrl?: string;
}

export interface EbayImportResult {
  ebayOrderId?: string;
  ebayOrderUrl?: string;
  currency?: CurrencyCode;
  internalShipping?: number;
  localTrackingCode?: string;
  shippingDate?: string;
  bundleTotalValue?: number;
  items: ParsedEbayCDItem[];
  warnings?: string[];
}

const ORDER_ID_REGEX = /\b(\d{2}-\d{5}-\d{5})\b/;

/**
 * Remove links Markdown mantendo apenas o texto visível: "[ Skip ](https://...)" -> "Skip"
 */
export function stripMarkdownLinksKeepText(input: string): string {
  if (!input) return '';
  return input.replace(/\[([^\]]*)\]\(\s*https?:\/\/[^)]+\)/g, '$1');
}

/**
 * Remove marcadores de lista e formatação Markdown (negrito, itálico, código, cabeçalhos)
 * mantendo apenas o texto limpo.
 */
export function stripMarkdownFormatting(input: string): string {
  if (!input) return '';
  let text = stripMarkdownLinksKeepText(input).trim();

  // Remove marcadores de lista / citação / título no início da linha
  text = text.replace(/^(?:>+\s*|#{1,6}\s+|[*+•]\s+|[-–—]\s+)/, '');

  // Desembrulha negrito/itálico/código (inclusive aninhados como **Banda – *Álbum* (2006)**)
  let prev = '';
  while (prev !== text) {
    prev = text;
    text = text
      .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/(?<!\w)___([^_]+)___(?!\w)/g, '$1')
      .replace(/(?<!\w)__([^_]+)__(?!\w)/g, '$1')
      .replace(/(?<!\w)_([^_]+)_(?!\w)/g, '$1')
      .replace(/`([^`]+)`/g, '$1');
  }

  // Remove asteriscos soltos residuais (ex: quando o fechamento de ** ficou na descrição)
  text = text.replace(/\*{1,3}/g, '');

  return text.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Separa o cabeçalho "Artista – Álbum (Ano)" de descrições longas em listas copiadas
 * (ex: "* **Killswitch Engage – *As Daylight Dies* (2006):** Edição limitada...").
 */
export function splitStructuredTitleAndDescription(rawLine: string): {
  titlePart: string;
  descriptionPart: string;
} {
  if (!rawLine) return { titlePart: '', descriptionPart: '' };
  const trimmed = rawLine.trim();

  // Caso 1: Cabeçalho em negrito Markdown com dois-pontos antes ou depois do fechamento:
  // "* **Artista – *Álbum* (2006):** Descrição..." ou "**Artista – Álbum**: Descrição..."
  const boldColonInside = trimmed.match(
    /^(?:(?:[*+•\-–—]|\d{1,2}[.)])\s+)?\*\*(.+?):\*\*\s*(.*)$/
  );
  if (boldColonInside) {
    return {
      titlePart: boldColonInside[1].trim(),
      descriptionPart: boldColonInside[2].trim(),
    };
  }

  const boldColonOutside = trimmed.match(
    /^(?:(?:[*+•\-–—]|\d{1,2}[.)])\s+)?\*\*(.+?)\*\*\s*:\s*(.+)$/
  );
  if (boldColonOutside) {
    return {
      titlePart: boldColonOutside[1].trim(),
      descriptionPart: boldColonOutside[2].trim(),
    };
  }

  const plain = stripMarkdownFormatting(trimmed);

  // Caso 2: Ano entre parênteses seguido de dois-pontos ou travessão descritivo:
  // "Killswitch Engage – As Daylight Dies (2006): Edição limitada..."
  const yearColonMatch = plain.match(
    /^(.+?\(\s*(?:19[6-9]\d|20[0-2]\d)\s*\))\s*[:–—-]\s*(.+)$/
  );
  if (yearColonMatch) {
    return {
      titlePart: yearColonMatch[1].trim(),
      descriptionPart: yearColonMatch[2].trim(),
    };
  }

  // Caso 3: Linha "Artista – Álbum: Descrição de edição..." (sem ano entre parênteses)
  const colonSplit = plain.match(/^(.+?\s+[-–—]\s+.+?)\s*:\s*(.+)$/);
  if (colonSplit) {
    const afterColon = colonSplit[2].trim();
    const looksLikeDescription =
      /^(?:edi[çc][ãa]o|vers[ãa]o|special\s+edition|limited\s+edition|deluxe|standard|remaster|embalagem|digipak|digipack|jewel\s*case|slipcase|cardboard|vinil|vinyl|lp\b|cd\b|importad[oa]|lacrad[oa]|usad[oa]|nov[oa]|original|com\s+|contendo|inclui|possui|acompanha|selo\b|caixa\b|capa\b|faixas?\s+b[ôo]nus)/i.test(
        afterColon
      ) ||
      (afterColon.length >= 45 && /[,(.]/.test(afterColon));

    if (looksLikeDescription) {
      return {
        titlePart: colonSplit[1].trim(),
        descriptionPart: afterColon,
      };
    }
  }

  return { titlePart: trimmed, descriptionPart: '' };
}

/**
 * Remove seções de ruído de páginas de anúncio do eBay copiadas com Ctrl+A / Cmd+A
 * (Similar Items, Inspired by your recent views, About this seller, Seller feedback, Top Sellers, rodapé)
 * preservando o cabeçalho do produto, preço, frete, Item specifics e Item description from the seller.
 */
export function stripEbayListingNoiseSections(rawText: string): string {
  if (!rawText) return '';

  const lines = rawText.split(/\r?\n/);
  const keptLines: string[] = [];
  let inNoiseSection = false;

  const noiseStartRegex =
    /^(?:similar\s+items|similar\s+sponsored\s+items|sponsored\s+items|inspired\s+by\s+your\s+recent\s+views|people\s+who\s+viewed\s+this\s+item\s+also\s+viewed|customers\s+ultimately\s+bought|related\s+sponsored\s+items|more\s+to\s+explore|related\s+searches|explore\s+related\s+items|about\s+this\s+seller|seller\s+feedback\b|product\s+ratings\s+and\s+reviews|ratings\s+and\s+reviews|shop\s+top\s+sellers\s+and\s+highly\s+rated\s+products|back\s+to\s+my\s+ebay|return\s+to\s+top|about\s+ebay\b)/i;

  const listingResumeRegex =
    /^(?:about\s+this\s+item|seller\s+assumes\s+all\s+responsibility|ebay\s+item\s+number\b|item\s+specifics\b|item\s+description\s+from\s+the\s+seller|order\s+info\b|item\s+info\b|payment\s+info\b|delivery\s+info\b|tracking\s+details\b)/i;

  for (const rawLine of lines) {
    const plainLine = stripMarkdownLinksKeepText(rawLine)
      .replace(/\s+/g, ' ')
      .trim();

    if (!plainLine) {
      if (!inNoiseSection) keptLines.push(rawLine);
      continue;
    }

    if (listingResumeRegex.test(plainLine)) {
      inNoiseSection = false;
    } else if (noiseStartRegex.test(plainLine)) {
      inNoiseSection = true;
    }

    if (!inNoiseSection) {
      keptLines.push(rawLine);
    }
  }

  return keptLines.join('\n');
}

/**
 * Extrai o Order ID (ex: 04-15363-94135) e monta a URL limpa do pedido no eBay
 */
export function extractEbayOrderInfo(input: string): {
  ebayOrderId?: string;
  ebayOrderUrl?: string;
} {
  if (!input || !input.trim()) return {};
  const trimmed = input.trim();

  const urlMatch = trimmed.match(
    /https?:\/\/(?:order|www)\.ebay\.[a-z.]+\/ord\/[^\s"<>)]+/i
  );
  if (urlMatch) {
    const cleanUrl = urlMatch[0].replace(/#\/?$/, '');
    try {
      const parsedUrl = new URL(cleanUrl);
      const orderIdParam = parsedUrl.searchParams.get('orderId');
      if (orderIdParam) {
        return {
          ebayOrderId: orderIdParam.trim(),
          ebayOrderUrl: `https://order.ebay.com/ord/show?orderId=${orderIdParam.trim()}`,
        };
      }
    } catch {
      // Continua para regex
    }
    const idFromUrl = cleanUrl.match(ORDER_ID_REGEX);
    return {
      ebayOrderId: idFromUrl ? idFromUrl[1] : undefined,
      ebayOrderUrl: cleanUrl,
    };
  }

  const idMatch = trimmed.match(ORDER_ID_REGEX);
  if (idMatch) {
    const orderId = idMatch[1];
    return {
      ebayOrderId: orderId,
      ebayOrderUrl: `https://order.ebay.com/ord/show?orderId=${orderId}`,
    };
  }

  return {};
}

/**
 * Extrai URLs públicas de anúncios do eBay (/itm/... ou ebay.us/...)
 * Também aceita URLs sem protocolo como "ebay.com/itm/840062942035"
 */
export function extractEbayListingUrls(input: string): string[] {
  if (!input) return [];

  const cleanedInput = stripEbayListingNoiseSections(input);

  // Adiciona https:// caso o usuário tenha colado direto da barra de endereços sem https:// (ex: "ebay.com/itm/840062942035")
  const normalizedInput = cleanedInput.replace(
    /(^|[\s(])((?:www\.|m\.)?ebay\.[a-z.]+\/itm\/[^\s"'<>)]+)/gi,
    '$1https://$2'
  );

  const matches = normalizedInput.match(
    /https?:\/\/(?:www\.|m\.)?(?:ebay\.[a-z.]+\/itm\/[^\s"'<>)]+|ebay\.us\/[^\s"'<>)]+)/gi
  );
  if (!matches) return [];

  const urls: string[] = [];
  const seen = new Set<string>();

  for (const raw of matches) {
    if (/\/ord\//i.test(raw)) continue;

    const itmMatch = raw.match(
      /^(https?:\/\/(?:www\.|m\.)?ebay\.[a-z.]+\/itm\/(?:[^/?#\s]+\/)?\d+)/i
    );
    const normalized = itmMatch
      ? itmMatch[1].replace('://m.ebay.', '://www.ebay.')
      : raw.replace(/[),.;]+$/, '');

    if (!seen.has(normalized)) {
      seen.add(normalized);
      urls.push(normalized);
    }
  }

  return urls;
}

/**
 * Extrai IDs numéricos de anúncios do eBay (10 a 14 dígitos) de URLs /itm/ ou textos "Item number: 840062942035"
 */
export function extractEbayItemIds(input: string): string[] {
  if (!input) return [];
  const cleanedInput = stripEbayListingNoiseSections(input);
  const ids = new Set<string>();

  const urlMatches = cleanedInput.matchAll(
    /\/itm\/(?:[^/?#\s]+\/)?(\d{10,14})\b/gi
  );
  for (const m of urlMatches) {
    ids.add(m[1]);
  }

  const labelMatches = cleanedInput.matchAll(
    /(?:item\s*(?:id|number|no\.?|#)|n[úu]mero\s*do\s*item|itemId=)\s*[:#-]?\s*(\d{10,14})\b/gi
  );
  for (const m of labelMatches) {
    ids.add(m[1]);
  }

  return Array.from(ids);
}

/**
 * Detecta se o título é de um Lote / Bundle e quantos CDs ele menciona (ex: "HIM CD/DVD ALBUM 6 BUNDLE" -> 6)
 */
export function detectBundleCountFromText(text: string): number | null {
  if (!text) return null;

  // Ex: "7 album cd bundle", "6 bundle", "bundle of 5 cds", "lot of 4 cds", "job lot 8 cds"
  const m1 = text.match(
    /\b(\d{1,2})\s*(?:x\s*)?(?:cd\/dvd\s*)?(?:albums?\s*)?(?:cds?\s*)?(?:bundle|lot|job\s*lot|lote)\b/i
  );
  if (m1) {
    const n = parseInt(m1[1], 10);
    if (n >= 2 && n <= 40) return n;
  }

  const m2 = text.match(
    /\b(?:bundle|lot|job\s*lot|lote)\s*(?:of|de|with|com)?\s*(\d{1,2})\s*(?:x\s*)?(?:cds?|albums?)\b/i
  );
  if (m2) {
    const n = parseInt(m2[1], 10);
    if (n >= 2 && n <= 40) return n;
  }

  const m3 = text.match(
    /\b(\d{1,2})\s*(?:x\s*)?(?:cd\s+albums|albums\s+cd\s+bundle)\b/i
  );
  if (m3) {
    const n = parseInt(m3[1], 10);
    if (n >= 2 && n <= 40) return n;
  }

  return null;
}

/**
 * Detecta se o título do anúncio refere-se a um Disco de Vinil (LP) ou CD
 */
export function detectMediaTypeFromTitle(rawTitle: string): MediaType {
  if (!rawTitle) return 'cd';
  if (
    /\b(?:vinyl|lps?|2lp|3lp|4lp|12\s*inch|12"|10\s*inch|7\s*inch|7"|180\s*g(?:ram)?|gatefold|picture\s*disc|colored\s*vinyl|coloured\s*vinyl|clear\s*vinyl|white\s*vinyl|black\s*vinyl)\b/i.test(
      rawTitle
    )
  ) {
    return 'vinyl';
  }
  return 'cd';
}

/**
 * Detecta quantidade de discos físicos de UM álbum (2CD, Double CD, + Bonus DVD, 3CD, Box Set, 2 LP, Double LP)
 */
export function detectDiscCountFromTitle(rawTitle: string): number {
  const t = rawTitle.toLowerCase();

  // Se for título de bundle ("6 bundle", "7 album cd bundle"), não confunde com Box Set de 1 álbum
  if (/\b(?:bundle|job\s*lot|lote)\b/i.test(t)) {
    return 1;
  }

  // Ex: "(with bonus dvd)" ou "cd + dvd" ou "cd/dvd" ou "e DVD de bastidores"
  if (
    /\b(?:with\s+bonus\s+dvd|cd\s*\+\s*dvd|cd\s*&\s*dvd|(?:com|e)\s+(?:bonus\s+|b[ôo]nus\s+)?dvd\b|dvd\s+(?:de\s+bastidores|b[ôo]nus|bonus))\b/i.test(
      t
    )
  ) {
    return 2;
  }

  const explicitMulti = t.match(
    /\b([2-9]|1\d)\s*(?:x\s*)?(?:cd|cds|disc|discs|lp|lps|vinyl)\b/i
  );
  if (explicitMulti) {
    const count = parseInt(explicitMulti[1], 10);
    if (count >= 2 && count <= 20) return count;
  }

  if (
    /\b(?:double\s+cd|2cd|2xcd|two\s+cd|double\s+lp|double\s+vinyl|2lp|2xlp|two\s+lp|duplo)\b/i.test(
      t
    )
  )
    return 2;
  if (
    /\b(?:triple\s+cd|3cd|3xcd|three\s+cd|triple\s+lp|triple\s+vinyl|3lp|3xlp|triplo)\b/i.test(
      t
    )
  )
    return 3;
  if (/\b(?:quad\s+cd|4cd|4xcd|quad\s+lp|4lp|4xlp)\b/i.test(t)) return 4;
  if (/\bbox\s*set\b/i.test(t)) return 3;

  return 1;
}

const KNOWN_UPPERCASE_BANDS = new Set([
  'HIM',
  'AFI',
  'AC/DC',
  'INXS',
  'MGMT',
  'NOFX',
  'POD',
  'P.O.D.',
  'REM',
  'R.E.M.',
  'U2',
  'CKY',
  'OMD',
  'KMFDM',
  'WASP',
  'W.A.S.P.',
]);

export function stripEbayArtifacts(str: string): string {
  if (!str) return '';
  return stripMarkdownFormatting(str)
    .replace(/\b(?:ebay|www\.ebay\.[a-z.]+)\b/gi, ' ')
    .replace(/^ebay\s*/i, '')
    .replace(/\s*\|\s*ebay.*$/i, '')
    .replace(/^[\s\-–—:|•*,/.]+|[\s\-–—:|•*,/.]+$/g, '')
    .trim();
}

function normalizeCase(str: string): string {
  if (!str) return str;
  const trimmed = stripEbayArtifacts(str);

  if (KNOWN_UPPERCASE_BANDS.has(trimmed.toUpperCase())) {
    return trimmed.toUpperCase();
  }
  const letters = trimmed.replace(/[^a-zA-Z]/g, '');
  if (
    letters.length >= 2 &&
    (trimmed === trimmed.toUpperCase() || trimmed === trimmed.toLowerCase())
  ) {
    return trimmed
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return trimmed;
}

/**
 * Extrai o nome do Artista de um título de Bundle (ex: "HIM CD/DVD ALBUM 6 BUNDLE VV CD BUNDLE" -> "HIM")
 */
export function extractArtistFromBundleTitle(rawTitle: string): string {
  if (!rawTitle) return '';

  const cleanRaw = stripEbayArtifacts(rawTitle);

  // Se houver separador explícito antes da parte de bundle
  const beforeKeywords = cleanRaw.match(
    /^([A-Za-z0-9&'.\s]{2,40}?)\s+(?:[-–—:]\s*)?(?:cd\/dvd|cd\s+bundle|cd\s+lot|album|albums|\d+\s*(?:x\s*)?(?:cd|album|bundle|lot)|bundle|job\s*lot|discography|collection)\b/i
  );
  if (beforeKeywords && beforeKeywords[1]) {
    const candidate = stripEbayArtifacts(
      beforeKeywords[1].replace(
        /\b(?:cd|dvd|vg\+?|vv|mint|rare|uk|bundle|album|albums)\b/gi,
        ''
      )
    );
    if (candidate.length >= 2) {
      return normalizeCase(candidate);
    }
  }

  return '';
}

/**
 * Limpa termos comuns de anúncios de CDs e Vinis (LPs) no eBay e separa em Artista e Álbum
 */
export function parseEbayListingTitle(
  rawTitle: string,
  fallbackArtist?: string
): {
  artist: string;
  albumTitle: string;
  mediaType: MediaType;
  discCount: number;
  releaseYear?: string;
  isBundleTitle?: boolean;
  bundleCount?: number;
} {
  // Separa eventual descrição longa em listas Markdown/estruturadas (ex: "* **Banda – *Álbum* (2006):** Edição...")
  const { titlePart } = splitStructuredTitleAndDescription(rawTitle);
  const plainTitleInput = stripMarkdownFormatting(titlePart || rawTitle);

  // Remove eventual preço colado no final da linha (ex: "... Limited Edition $13.00")
  const titleWithoutTrailingPrice = plainTitleInput
    .replace(
      /\s+(?:£|US\s*\$|\$|€|¥|R\$|\b(?:GBP|USD|EUR|JPY|BRL)\b)\s*\d+(?:[.,]\d{1,2})?\s*$/i,
      ''
    )
    .trim();

  const mediaType = detectMediaTypeFromTitle(titleWithoutTrailingPrice);
  const bundleCount = detectBundleCountFromText(titleWithoutTrailingPrice);
  const isBundleTitle =
    bundleCount !== null ||
    /\b(?:bundle|job\s*lot|lote)\b/i.test(titleWithoutTrailingPrice);

  if (isBundleTitle) {
    const bundleArtist =
      fallbackArtist || extractArtistFromBundleTitle(titleWithoutTrailingPrice);
    return {
      artist: bundleArtist,
      albumTitle: '',
      mediaType,
      discCount: 1,
      isBundleTitle: true,
      bundleCount: bundleCount || undefined,
    };
  }

  // Detecta quantidade de discos no título completo (incluindo menção a DVD bônus na descrição)
  const discCount = detectDiscCountFromTitle(rawTitle);
  // Prioriza ano isolado (que não faça parte de um intervalo como "1997-2003")
  const standaloneYears = [
    ...titleWithoutTrailingPrice.matchAll(
      /(?<!-)(\b(?:19[6-9]\d|20[0-2]\d)\b)(?!\s*[-–]\s*\d{4})/g
    ),
  ];
  const anyYearMatch = titleWithoutTrailingPrice.match(
    /\b(19[6-9]\d|20[0-2]\d)\b/
  );
  const releaseYear =
    standaloneYears.length > 0
      ? standaloneYears[standaloneYears.length - 1][1]
      : anyYearMatch
      ? anyYearMatch[1]
      : undefined;

  let cleaned = stripEbayArtifacts(titleWithoutTrailingPrice)
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/^details\s+about\s+/i, '')
    // Remove numeração de lista no início (ex: "1 . Love Metal." -> "Love Metal")
    .replace(/^\s*\d{1,2}\s*[.)\-:]\s*/, '')
    // Remove tags de promo do vendedor britânico ("The Cheap Fast Free Post", "Fast & Free Post")
    .replace(
      /\b(?:the\s+cheap\s+fast\s+free\s+post|fast\s*(?:&|and)?\s*free\s*post|free\s*post|free\s*uk\s*delivery)\b/gi,
      ' '
    )
    // Remove termos de mídia comuns no final
    .replace(
      /\b(?:standard\s*jewel\s*case|jewel\s*case|digipak|digipack|digisleeve|cardboard\s*(?:fold|sleeve)(?:\s*edition)?|card\s*sleeve|paper\s*sleeve|slipcase|mini\s*lp|sony\s*bmg|rca\s*rock|rca|sire\s*records|bmg)\b/gi,
      ' '
    )
    // Remove "(with bonus dvd)" ou similares após já termos detectado discCount
    .replace(/\(\s*with\s*bonus[^)]*\)/gi, ' ')
    .replace(/\(\s*witth\s*bonus[^)]*\)/gi, ' ')
    .replace(
      /[\[(]\s*(?:cd|audio\s*cd|2\s*cd|double\s*cd|3\s*cd|vinyl|lp|2\s*lp|double\s*lp|clear\s*vinyl|white\s*vinyl|colored\s*vinyl|deluxe[^)\]]*|remaster[^)\]]*|digipak|digipack|jewel\s*case|uk\s*import|japan\s*import|new|sealed|vg\+|very\s*good|mint|nm|ex|\d{4})\s*[\])]/gi,
      ' '
    )
    // Remove descritores de Vinil (Clear Vinyl, White Vinyl, Colored Vinyl, 2 LP, Vinyl LP, 180g, Gatefold, etc.)
    .replace(
      /\b(?:(?:clear|white|black|red|blue|green|yellow|orange|purple|pink|gold|silver|colored|coloured|splatter|marbled|transparent|translucent|opaque|heavyweight)\s+)*(?:vinyl\s+lps?|lps?\s+vinyl|[2-9]\s*x?\s*lps?|double\s+lps?|triple\s+lps?|double\s+vinyl|triple\s+vinyl|vinyl\s*albums?|vinyl\s*records?|vinyl)\b/gi,
      ' '
    )
    .replace(
      /\b(?:12\s*inch|12"|10\s*inch|7\s*inch|7"|180\s*g(?:ram)?|gatefold|picture\s*disc)\b/gi,
      ' '
    )
    .replace(
      /\b(?:audio\s*cd|music\s*cd|compact\s*disc|cd\s*album|album\s*cd|rock\s*cd|cd\/dvd|[2-9]\s*x?\s*cd\s*set|double\s*cd|triple\s*cd|deluxe\s*edition|special\s*edition|limited\s*edition|expanded\s*edition|collector'?s\s*edition|anniversary\s*edition|standard\s*edition|remastered|digipak|digipack|jewel\s*case|brand\s*new|new\s*&\s*sealed|factory\s*sealed|sealed|very\s*good\s*condition|good\s*condition|like\s*new|near\s*mint|mint\s*condition|vg\+|vv|nm|fast\s*(?:&|and)?\s*free\s*(?:post|shipping|p&p|delivery)|free\s*(?:uk\s*)?(?:tracked\s*)?(?:postage|post|shipping|p&p|delivery)|uk\s*seller|official\s*release|import|obi\s*strip|w\/\s*obi)\b/gi,
      ' '
    )
    .replace(/(?:^|\s+)[-:•|]?\s*\bcds?\b\s*[-:•|]?(?:\s+|$)/gi, ' ')
    .replace(/(?:\s+)[-:•|]?\s*\blps?\b\s*[-:•|]?(?:\s+|$)/gi, ' ')
    .replace(/\b(19[6-9]\d|20[0-2]\d)\b\s*$/g, ' ')
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/(?:\s*[-–—:|•]\s*){2,}/g, ' - ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:|•,/.]+|[\s\-–—:|•,/.]+$/g, '')
    .trim();

  if (!cleaned) {
    cleaned = rawTitle.trim();
  }

  const separatorMatch = cleaned.match(
    /^(.+?)\s+(?:[-–—:/|]|\bby\b)\s+(.+)$/i
  );

  let artist = fallbackArtist || '';
  let albumTitle = '';

  if (separatorMatch) {
    if (/\s+by\s+/i.test(cleaned) && !cleaned.includes(' - ')) {
      albumTitle = separatorMatch[1].trim();
      artist = separatorMatch[2].trim();
    } else {
      artist = separatorMatch[1].trim();
      albumTitle = separatorMatch[2].trim();
    }
  } else if (!artist) {
    // Tenta reconhecer bandas populares no início do título (ex: "System of a Down Hypnotize 2005", "HIM Greatest Lovesongs...")
    const commonPrefixBands = [
      'System of a Down',
      'System Of A Down',
      'HIM',
      'Trivium',
      'Linkin Park',
      'Iron Maiden',
      'Metallica',
      'Slipknot',
      'Avenged Sevenfold',
      'Nightwish',
      'Evanescence',
      'Deftones',
      'Korn',
      'Rammstein',
      'Green Day',
      'Blink-182',
    ];
    for (const b of commonPrefixBands) {
      if (cleaned.toLowerCase().startsWith(b.toLowerCase())) {
        artist = b;
        albumTitle = cleaned.slice(b.length).trim();
        break;
      }
    }
    if (!albumTitle) {
      albumTitle = cleaned;
    }
  } else {
    albumTitle = cleaned;
  }

  artist = stripEbayArtifacts(artist);
  albumTitle = stripEbayArtifacts(albumTitle)
    // Remove palavras soltas residuais de gênero ou mídias no final (preservando títulos como "Love Metal", "Heavy Metal")
    .replace(/\b(?:cd\s*album|album|rock\s*\/\s*metal|pop\s*\/\s*rock)\b\s*$/gi, '')
    .replace(
      /(?<!\b(?:love|heavy|black|death|doom|nu|power|thrash|speed|gothic|symphonic|full)\s+)\b(?:rock|metal)\b\s*$/gi,
      ''
    )
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/^[\s\-–—:|•,.]+|[\s\-–—:|•,.]+$/g, '')
    .trim();

  // Correções ortográficas comuns de vendedores em álbuns famosos (ex: "Raserblade Romance" -> "Razorblade Romance")
  if (/^raserblade\s+romance$/i.test(albumTitle)) {
    albumTitle = 'Razorblade Romance';
  }

  return {
    artist: normalizeCase(artist),
    albumTitle: normalizeCase(albumTitle || cleaned),
    mediaType,
    discCount,
    releaseYear,
  };
}

/**
 * Extrai uma lista numerada ou com marcadores de álbuns dentro da descrição do vendedor
 * Ex:
 * 1 . Love Metal.
 * 2. Dark Light.
 * 3. Venus Doom.
 */
export function extractNumberedAlbumsFromDescription(
  descriptionText: string,
  defaultArtist: string = ''
): ParsedEbayCDItem[] {
  if (!descriptionText) return [];

  const lines = descriptionText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const numberedItems: ParsedEbayCDItem[] = [];

  for (const line of lines) {
    // Casa linhas como "1 . Love Metal.", "2. Dark Light.", "1) Album", "1. **Banda – *Álbum* (2006):** Descrição..."
    const match = line.match(/^\s*(\d{1,2})\s*[.)\-:]\s*(.{2,400})$/);
    if (match) {
      const rawAlbumLine = match[2].trim();
      const { titlePart } = splitStructuredTitleAndDescription(rawAlbumLine);
      const cleanTitlePart = stripMarkdownFormatting(titlePart);
      if (cleanTitlePart.length > 120) {
        continue;
      }

      // Ignora hashes técnicos ou IDs hexadecimais (ex: a8c1ce17.1793160199.bb2e65d ou 0.5d84917...)
      if (
        /^[a-f0-9]{4,}\.[a-f0-9]{4,}/i.test(rawAlbumLine) ||
        /\b[a-f0-9]{8,}\.[a-f0-9]{6,}/i.test(rawAlbumLine) ||
        /^[a-z0-9._\-]{12,}$/i.test(rawAlbumLine) ||
        /\b(?:reference\s*id|something\s*went\s*wrong|rlogid|sessionid)\b/i.test(
          rawAlbumLine
        )
      ) {
        continue;
      }

      // Evita linhas que sejam políticas do vendedor
      if (
        /\b(?:days?\s+returns?|buyer\s+pays|free\s+uk|postage|condition|offers?\s+considered|discs?\s+and\s+covers?|tracked\s+post|business\s+information|all\s+rights\s+reserved)\b/i.test(
          rawAlbumLine
        )
      ) {
        continue;
      }

      // Uma linha de título real precisa ter letras legíveis e não apenas códigos
      const letterCount = (rawAlbumLine.match(/[a-zA-Z]/g) || []).length;
      if (letterCount < 3) {
        continue;
      }

      const parsed = parseEbayListingTitle(rawAlbumLine, defaultArtist);
      if (parsed.albumTitle) {
        numberedItems.push({
          rawTitle: rawAlbumLine,
          artist: parsed.artist || defaultArtist,
          albumTitle: parsed.albumTitle,
          mediaType: parsed.mediaType,
          discCount: parsed.discCount,
          releaseYear: parsed.releaseYear,
        });
      }
    }
  }

  return numberedItems;
}

/**
 * Detecta a moeda e o valor numérico em uma string como "£12.99", "GBP 18.00", "US $9.99", "EUR 8,50"
 */
export function parsePriceAndCurrency(text: string): {
  amount?: number;
  currency?: CurrencyCode;
} {
  if (!text) return {};

  // Ignora valores aproximados secundários do eBay como "Approximately US $24.02" ou "(approx US $1.22)"
  const cleanedText = text.replace(
    /\(?\b(?:approximately|approx\.?)\s*(?:£|US\s*\$|\$|€|¥|R\$|\b(?:GBP|USD|EUR|JPY|BRL)\b)\s*\d+(?:[.,]\d{1,2})?\)?/gi,
    ''
  );

  let currency: CurrencyCode | undefined;
  if (/£|\bGBP\b|\bRoyal\s*Mail\b|\bUK\s*Tracked\b|\bFree\s*UK\b/i.test(cleanedText))
    currency = 'GBP';
  else if (/€|\bEUR\b/i.test(cleanedText)) currency = 'EUR';
  else if (/¥|\bJPY\b/i.test(cleanedText)) currency = 'JPY';
  else if (/R\$|\bBRL\b/i.test(cleanedText)) currency = 'BRL';
  else if (/\$|\bUSD\b/i.test(cleanedText)) currency = 'USD';

  const priceMatch = cleanedText.match(
    /(?:£|US\s*\$|\$|€|¥|R\$|\b(?:GBP|USD|EUR|JPY|BRL)\b)\s*(\d{1,5}(?:[.,]\d{1,2})?)/i
  );

  if (priceMatch) {
    const normalizedNum = priceMatch[1].replace(',', '.');
    const val = parseFloat(normalizedNum);
    if (!Number.isNaN(val)) {
      return { amount: val, currency };
    }
  }

  return { currency };
}

/**
 * Valida se um código de rastreio extraído parece realmente um código postal (contém números e letras, e não palavras comuns como AVAILABLE)
 */
export function isValidTrackingCodeCandidate(candidate: string): boolean {
  if (!candidate) return false;
  const upper = candidate.trim().toUpperCase();
  if (upper.length < 8 || upper.length > 26) return false;

  const bannedWords = new Set([
    'AVAILABLE',
    'PROVIDED',
    'UPLOADED',
    'INFORMATION',
    'DETAILS',
    'TRACKING',
    'DELIVERED',
    'DISPATCHED',
    'SHIPPING',
    'UNAVAILABLE',
    'NUMBER',
  ]);
  if (bannedWords.has(upper)) return false;

  // Todo código de rastreio real possui pelo menos 3 dígitos numéricos
  const digitCount = (upper.match(/\d/g) || []).length;
  return digitCount >= 3;
}

/**
 * Faz o parse de texto copiado direto da página de detalhes do pedido do eBay (order.ebay.com)
 * OU da página do anúncio (ebay.com/itm/...)
 */
export function parseEbayOrderCopiedText(rawText: string): EbayImportResult {
  const { ebayOrderId, ebayOrderUrl } = extractEbayOrderInfo(rawText);
  const cleanedRawText = stripEbayListingNoiseSections(rawText);
  const plainSectionText = stripMarkdownLinksKeepText(cleanedRawText);

  const lines = plainSectionText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let detectedCurrency: CurrencyCode | undefined;
  let internalShipping: number | undefined;
  let localTrackingCode: string | undefined;
  let specificArtist = '';
  let specificReleaseTitle = '';

  // Detecta moeda inicial com base no texto limpo (sem carrosséis de anúncios em outras moedas)
  if (
    /£|\bGBP\b|\bRoyal\s*Mail\b|\bUK\s*Tracked\b|\bFree\s*UK\b|\bUnited\s*Kingdom\b/i.test(
      plainSectionText
    )
  ) {
    detectedCurrency = 'GBP';
  } else if (/€|\bEUR\b/i.test(plainSectionText)) {
    detectedCurrency = 'EUR';
  } else if (/¥|\bJPY\b/i.test(plainSectionText)) {
    detectedCurrency = 'JPY';
  } else if (/R\$|\bBRL\b/i.test(plainSectionText)) {
    detectedCurrency = 'BRL';
  } else if (/\$|\bUSD\b/i.test(plainSectionText)) {
    detectedCurrency = 'USD';
  }

  const itemSpecificLabelsRegex =
    /^(?:type|format|language|release\s*title|album\s*title|case\s*type|genre|style|record\s*label|release\s*year|country|edition|condition|features|era|artist|artista|category|breadcrumb)\b/i;

  // 0. Tenta extrair "Artist: HIM" e "Release Title: love metal" dos Item Specifics se o usuário copiou a página do anúncio
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!specificArtist) {
      const m1 = line.match(
        /^(?:artist|artista)\s*[:\t\s]\s*([A-Za-z0-9&'.\s]{2,40})$/i
      );
      if (m1 && !itemSpecificLabelsRegex.test(m1[1].trim())) {
        specificArtist = normalizeCase(m1[1]);
      } else {
        const m2 = line.match(
          /\b(?:artist|artista)\s*[:\t]?\s*([A-Za-z0-9&'.\s]{2,30}?)(?:\s+(?:type|title|condition|genre|format|label|language|case|country|release)|\s*$)/i
        );
        if (m2 && !itemSpecificLabelsRegex.test(m2[1].trim())) {
          specificArtist = normalizeCase(m2[1]);
        } else if (
          /^(?:artist|artista)$/i.test(line) &&
          lines[i + 1] &&
          !itemSpecificLabelsRegex.test(lines[i + 1])
        ) {
          specificArtist = normalizeCase(lines[i + 1]);
        }
      }
    }

    if (!specificReleaseTitle) {
      const rtInline = line.match(
        /^(?:release\s*title|album\s*title|t[íi]tulo(?:\s*do\s*[áa]lbum|\s*de\s*lan[çc]amento)?)\s*[:\t]\s*(.{2,80})$/i
      );
      if (rtInline && !itemSpecificLabelsRegex.test(rtInline[1].trim())) {
        specificReleaseTitle = normalizeCase(rtInline[1].trim());
      } else if (
        /^(?:release\s*title|album\s*title)$/i.test(line) &&
        lines[i + 1] &&
        !itemSpecificLabelsRegex.test(lines[i + 1])
      ) {
        specificReleaseTitle = normalizeCase(lines[i + 1]);
      }
    }
  }

  // 1. Detecta código de rastreio real (precisa ter dígitos!)
  // Suporta tanto "Tracking number: XYZ" quanto o layout novo do eBay US ("Tracking details \n Number \n 9449008106245751895056")
  const trackingMatches = plainSectionText.matchAll(
    /(?:tracking\s*(?:details[\s\r\n]+)?(?:number|no\.?|#)?|rastreamento|rastreio)\s*[:#-\s]\s*([A-Z0-9]{8,26})\b/gi
  );
  for (const m of trackingMatches) {
    if (isValidTrackingCodeCandidate(m[1])) {
      localTrackingCode = m[1].toUpperCase();
      break;
    }
  }

  if (!localTrackingCode) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Ex: "Number 9449008106245751895056" (mas ignora "Item number:" e "Order number:")
      const inlineNumMatch = line.match(/^number\s*[:\t\s]\s*([A-Z0-9]{10,26})$/i);
      if (inlineNumMatch && isValidTrackingCodeCandidate(inlineNumMatch[1])) {
        localTrackingCode = inlineNumMatch[1].toUpperCase();
        break;
      }
      if (/^number$/i.test(line) && lines[i + 1]) {
        const nextCandidate = lines[i + 1].trim();
        if (
          /^[A-Z0-9]{10,26}$/i.test(nextCandidate) &&
          isValidTrackingCodeCandidate(nextCandidate)
        ) {
          localTrackingCode = nextCandidate.toUpperCase();
          break;
        }
      }
    }
  }

  // 2. Detecta frete priorizando valor numérico explícito ("Shipping: GBP 0.91", "Shipping $5.00") antes de "Free"
  const shippingMatch = plainSectionText.match(
    /(?:^|\n)\s*(?:shipping|postage|p&p|frete|envio)(?!\s*(?:address|returns|\s*and\s*payments))\s*[:\t\r\n\s]+(?:£|US\s*\$|\$|€|¥|R\$|\b(?:GBP|USD|EUR)\b)\s*(\d+(?:[.,]\d{1,2})?)/i
  );
  if (shippingMatch && shippingMatch[1]) {
    internalShipping = parseFloat(shippingMatch[1].replace(',', '.'));
  } else if (
    /\bfree\s+(?:royal\s+mail|uk\s+tracked|postage|shipping|delivery|p&p)\b/i.test(
      plainSectionText
    ) ||
    /(?:shipping|delivery|postage|p&p|frete)\s*[:\t]?\s*free\b/i.test(
      plainSectionText
    )
  ) {
    internalShipping = 0;
  }

  // 3. Detecta o preço principal dos itens no texto (priorizando "1 item $13.00" / "Unit price" / "or Best Offer" sobre "Order total $18.00" que soma frete)
  let mainDetectedPrice: number | undefined;
  let fallbackTotalPrice: number | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const prevLine = i > 0 ? lines[i - 1] : '';
    if (/approximately/i.test(line)) continue;
    // Ignora linhas de frete, reembolso ou cartão ("Ending in 1615 $18.00", "Total refunded -$5.00", ou linha logo abaixo de "Shipping:")
    if (
      /\b(?:shipping|postage|refund|refunded|ending\s+in|amount\s+paid|tax)\b/i.test(
        line
      ) ||
      /^(?:shipping|postage|p&p|frete|envio)\s*:?$/i.test(prevLine)
    ) {
      continue;
    }

    // Caso o eBay US quebre "1 item" e "$28.00" em linhas consecutivas
    if (/^\d+\s*items?$/i.test(line) && lines[i + 1]) {
      const nextP = parsePriceAndCurrency(lines[i + 1]);
      if (nextP.amount !== undefined && mainDetectedPrice === undefined) {
        mainDetectedPrice = nextP.amount;
        if (nextP.currency) detectedCurrency = nextP.currency;
        continue;
      }
    }

    const pInfo = parsePriceAndCurrency(line);
    if (pInfo.amount !== undefined) {
      if (pInfo.currency && !detectedCurrency) {
        detectedCurrency = pInfo.currency;
      }
      if (
        !/(?:^|\b)(?:order\s+)?total\b/i.test(line) &&
        /(?:unit\s*price|or\s*best\s*offer|item\s*price|\b\d+\s*items?\b|subtotal|sold\s*for|winning\s*bid)/i.test(
          line
        )
      ) {
        if (mainDetectedPrice === undefined) {
          mainDetectedPrice = pInfo.amount;
        }
      } else if (
        /(?:price|bid|total)/i.test(line) ||
        /^[\s£$€A-Z0-9.,]+$/i.test(line)
      ) {
        if (fallbackTotalPrice === undefined) {
          fallbackTotalPrice = pInfo.amount;
        }
      }
    }
  }
  if (mainDetectedPrice === undefined) {
    mainDetectedPrice = fallbackTotalPrice;
  }

  // 4. Verifica se o texto contém uma lista numerada de álbuns (como na descrição de um bundle: "1. Love Metal", "2. Dark Light"...)
  // Procura também um artista mencionado antes da lista (ex: "HIM 7 album cd bundle.")
  if (!specificArtist) {
    for (const line of lines) {
      const bundleHeaderArtist = extractArtistFromBundleTitle(line);
      if (bundleHeaderArtist) {
        specificArtist = bundleHeaderArtist;
        break;
      }
    }
  }

  const numberedAlbums = extractNumberedAlbumsFromDescription(
    plainSectionText,
    specificArtist
  );
  if (numberedAlbums.length >= 2) {
    const unitPriceEach =
      mainDetectedPrice !== undefined
        ? Number((mainDetectedPrice / numberedAlbums.length).toFixed(4))
        : undefined;

    return {
      ebayOrderId,
      ebayOrderUrl,
      currency: detectedCurrency,
      internalShipping,
      localTrackingCode,
      bundleTotalValue: mainDetectedPrice,
      items: numberedAlbums.map((item) => ({
        ...item,
        unitPrice: unitPriceEach,
        currency: detectedCurrency,
      })),
    };
  }

  // 5. Procura itens de CD no texto do pedido (order.ebay.com) ou página do anúncio
  const items: ParsedEbayCDItem[] = [];
  const seenNormalizedTitles = new Set<string>();

  const ignoredLinePattern =
    /^(?:order\s*total|subtotal|item\s*\(\d+\)|items\s*\(\d+\)|\d+\s*items?\b|shipping|delivery|postage|tax|vat|total|amount\s*paid|total\s*refunded|you\s*got\s*a\s*refund|ending\s*in\s*\d+|arrives\b|arriving\b|paid\b|tracking\s*available|tracking\s*provided|tracking\s*details|order\s*info|time\s*placed|sold\s*by|item\s*info|item\s*number|ebay\s*item\s*number|item\s*specifics|about\s*this\s*item|number\b|united\s*states|united\s*kingdom|orlando,\s*florida|how\s*do\s*you\s*like|tell\s*us\s*what\s*you\s*think|we're\s*required\s*by\s*law|learn\s*more|estimated\s*delivery|order\s*number|order\s*id|seller|payment|returns|view\s*order|track\s*package|buy\s*it\s*again|contact\s*seller|leave\s*feedback|more\s*actions|see\s*details|you\s*bought\s*this\s*item|condition|very\s*good\s*:|good\s*:|like\s*new\s*:|brand\s*new\s*:|acceptable\s*:|used\b|new\b|ended|located\s*in|cancellations|shop\s*with\s*confidence|ebay\s*money\s*back|get\s*the\s*item\s*you\s*ordered|item\s*description|seller\s*business|have\s*one\s*to\s*sell|sell\s*one\s*like\s*this|sell\s*something\s*else|skip\s*to\s*main\s*content|shop\s*by\s*category|approximately|quantity|unit\s*price|case\s*type|release\s*title|record\s*label|breadcrumb)/i;

  const boilerplateSubstringPattern =
    /\b(?:ebay\s*money\s*back\s*guarantee|get\s*the\s*item\s*you\s*ordered|opens\s*in\s*a\s*new\s*(?:window|tab|dialog)|read\s*more\s*about\s*the\s*condition|an\s*item\s*that\s*is\s*used|no\s*damage\s*to\s*the\s*jewel\s*case|seller\s*assumes\s*all\s*responsibility|seller\s*does\s*not\s*accept\s*returns|for\s*more\s*information\s*about\s*returns|see\s*details\s*for\s*shipping|feedback\s*left\s*by\s*buyer)\b/i;

  let inItemSpecificsBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/^item\s*specifics\b/i.test(line)) {
      inItemSpecificsBlock = true;
      continue;
    }
    if (
      /^(?:item\s*description(?:\s*from\s*the\s*seller)?|(?:order|item|payment|delivery)\s*info)\b/i.test(
        line
      )
    ) {
      inItemSpecificsBlock = false;
      continue;
    }
    if (inItemSpecificsBlock) {
      continue;
    }

    // Ignora linhas que são puramente preço ("GBP 18.00Unit price", "GBP 18.00", "Approximately US $24.02") ou boilerplate
    if (
      ignoredLinePattern.test(line) ||
      boilerplateSubstringPattern.test(line) ||
      /unit\s*price/i.test(line) ||
      /best\s*offer/i.test(line) ||
      /^\d+\s*bids?\b/i.test(line) ||
      /^(?:£|US\s*\$|\$|€|R\$|\b(?:GBP|USD|EUR)\b)\s*-?\d+(?:[.,]\d{1,2})?/i.test(
        line
      )
    ) {
      const p = parsePriceAndCurrency(line);
      if (p.currency && !detectedCurrency) detectedCurrency = p.currency;
      continue;
    }

    const isBareUrl = /^(?:https?:\/\/|(?:www\.|m\.)?ebay\.[a-z.]+\/)/i.test(
      line
    );

    const { titlePart } = splitStructuredTitleAndDescription(line);
    const candidateTitle = stripMarkdownFormatting(titlePart);

    const isLikelyTitle =
      candidateTitle.length >= 8 &&
      candidateTitle.length <= 160 &&
      !isBareUrl &&
      (/\bcd\b|\bdvd\b|\bvinyl\b|\blp\b|\b2lp\b|\b180g\b|\bgatefold\b|album|bundle|edition|disc|box\s*set/i.test(
        candidateTitle
      ) ||
        /\s+[-–—]\s+/.test(candidateTitle));

    if (!isLikelyTitle) continue;

    // Se a linha do título terminar com o preço (ex: "Him Tears On Tape Clear Vinyl LP 2024 Limited Edition $13.00"), extrai o preço inline
    let inlineTitlePrice: number | undefined;
    const inlinePriceMatch = line.match(
      /\s+((?:£|US\s*\$|\$|€|¥|R\$|\b(?:GBP|USD|EUR)\b)\s*\d+(?:[.,]\d{1,2})?)\s*$/i
    );
    if (inlinePriceMatch) {
      const pInline = parsePriceAndCurrency(inlinePriceMatch[1]);
      if (pInline.amount !== undefined) {
        inlineTitlePrice = pInline.amount;
        if (pInline.currency && !detectedCurrency) {
          detectedCurrency = pInline.currency;
        }
      }
    }

    const cleanLineForDedup = line
      .replace(
        /\s+(?:£|US\s*\$|\$|€|¥|R\$|\b(?:GBP|USD|EUR)\b)\s*\d+(?:[.,]\d{1,2})?\s*$/i,
        ''
      )
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    if (seenNormalizedTitles.has(cleanLineForDedup)) {
      continue; // Evita duplicar quando o eBay repete o título na imagem e no link
    }
    seenNormalizedTitles.add(cleanLineForDedup);

    // Olha nas próximas 1 a 10 linhas pelo preço deste item (incluindo "GBP 18.00Unit price" ou "GBP 15.00or Best Offer")
    let foundPrice: number | undefined = inlineTitlePrice;
    let foundQty = 1;
    for (let j = i + 1; j <= Math.min(lines.length - 1, i + 10); j++) {
      const nextLine = lines[j];
      const qtyMatch = nextLine.match(
        /(?:quantity|qty|quantidade)\s*[:#]?\s*(\d+)/i
      );
      if (qtyMatch) {
        foundQty = Math.max(1, parseInt(qtyMatch[1], 10) || 1);
      }

      if (/approximately/i.test(nextLine)) continue;

      if (
        foundPrice === undefined &&
        (/^(?:£|US\s*\$|\$|€|R\$|\b(?:GBP|USD|EUR)\b)\s*\d+(?:[.,]\d{1,2})?(?:\s*unit\s*price|\s*or\s*best\s*offer)?$/i.test(
          nextLine
        ) ||
          /(?:item\s*price|unit\s*price|price)\s*[:#]?\s*(?:£|US\s*\$|\$|€|\b(?:GBP|USD|EUR)\b)/i.test(
            nextLine
          ))
      ) {
        const p = parsePriceAndCurrency(nextLine);
        if (p.amount !== undefined) {
          foundPrice = p.amount;
          if (p.currency && !detectedCurrency) detectedCurrency = p.currency;
          break;
        }
      }
    }

    const effectivePrice = foundPrice ?? mainDetectedPrice;
    const parsedTitle = parseEbayListingTitle(line, specificArtist);

    // Se o título no pedido for um Bundle (ex: "HIM CD/DVD ALBUM 6 BUNDLE VV CD BUNDLE")
    if (parsedTitle.isBundleTitle) {
      const count = parsedTitle.bundleCount || 2;
      const artistName = parsedTitle.artist || specificArtist || '';
      const unitBundlePrice =
        effectivePrice !== undefined
          ? Number((effectivePrice / count).toFixed(4))
          : undefined;
      const itemLabel = parsedTitle.mediaType === 'vinyl' ? 'Vinil' : 'CD';

      for (let k = 0; k < count; k++) {
        items.push({
          rawTitle: line,
          artist: artistName,
          albumTitle: `${itemLabel} #${k + 1} do Lote${artistName ? ` (${artistName})` : ''}`,
          mediaType: parsedTitle.mediaType,
          discCount: 1,
          unitPrice: unitBundlePrice,
          currency: detectedCurrency,
        });
      }
    } else {
      let resolvedAlbumTitle = parsedTitle.albumTitle;
      if (
        specificReleaseTitle &&
        (!resolvedAlbumTitle ||
          resolvedAlbumTitle
            .toLowerCase()
            .startsWith(specificReleaseTitle.toLowerCase()))
      ) {
        resolvedAlbumTitle = specificReleaseTitle;
      }

      items.push({
        rawTitle: line,
        artist: parsedTitle.artist || specificArtist,
        albumTitle: resolvedAlbumTitle,
        mediaType: parsedTitle.mediaType,
        discCount: parsedTitle.discCount,
        releaseYear: parsedTitle.releaseYear,
        unitPrice: effectivePrice,
        quantity: foundQty,
        currency: detectedCurrency,
      });
    }
  }

  // Fallback se nenhum título na página bateu na heurística mas os Item Specifics tinham Artist + Release Title
  if (items.length === 0 && (specificArtist || specificReleaseTitle)) {
    items.push({
      rawTitle: `${specificArtist} - ${specificReleaseTitle}`.trim(),
      artist: specificArtist,
      albumTitle: specificReleaseTitle || specificArtist,
      mediaType: 'cd',
      discCount: 1,
      unitPrice: mainDetectedPrice,
      quantity: 1,
      currency: detectedCurrency,
    });
  }

  // Vincula ebayListingUrl se houver link ou Item ID no texto limpo
  if (items.length > 0) {
    const cleanListingUrls = extractEbayListingUrls(cleanedRawText);
    const cleanItemIds = extractEbayItemIds(cleanedRawText);
    const defaultDomain =
      detectedCurrency === 'USD'
        ? 'https://www.ebay.com/itm'
        : 'https://www.ebay.co.uk/itm';

    items.forEach((item, idx) => {
      if (!item.ebayListingUrl) {
        if (cleanListingUrls[idx]) {
          item.ebayListingUrl = cleanListingUrls[idx];
        } else if (cleanItemIds[idx]) {
          item.ebayListingUrl = `${defaultDomain}/${cleanItemIds[idx]}`;
        } else if (idx === 0 && cleanListingUrls[0]) {
          item.ebayListingUrl = cleanListingUrls[0];
        } else if (idx === 0 && cleanItemIds[0]) {
          item.ebayListingUrl = `${defaultDomain}/${cleanItemIds[0]}`;
        }
      }
    });
  }

  return {
    ebayOrderId,
    ebayOrderUrl,
    currency: detectedCurrency,
    internalShipping,
    localTrackingCode,
    bundleTotalValue: mainDetectedPrice,
    items,
  };
}
