/**
 * R-01: the company logo of every PDF (invoice, quote, purchase order, amendment, completion report, legal notice).
 *
 * - No frame, no background, no padding: the logo is printed as uploaded (a grey area can only come from the file).
 * - A wide, left-aligned area: 200 × 68 pt (the height the old 68 × 68 box already used, so the header keeps its
 *   vertical allowance). `contain` keeps the aspect ratio of square, landscape and portrait logos: never stretched,
 *   never cropped; the logo sits against the left edge and the top of the area.
 * - Without a logo, the company name stands in (no "NO LOGO" box).
 */
import { Image, Text, View } from '@react-pdf/renderer';

export const PDF_LOGO_AREA = { width: 200, height: 68 } as const;

const logoStyle = {
  width: PDF_LOGO_AREA.width,
  height: PDF_LOGO_AREA.height,
  objectFit: 'contain' as const,
  objectPositionX: 0,
  objectPositionY: 0,
};

const nameAreaStyle = {
  width: PDF_LOGO_AREA.width,
  minHeight: 40,
  justifyContent: 'center' as const,
};

const nameStyle = {
  fontSize: 15,
  fontWeight: 700,
  color: '#0f172a',
};

export function PdfLogo({ logoUrl, companyName }: { logoUrl?: string | null; companyName?: string | null }) {
  if (logoUrl) {
    // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt attribute
    return <Image style={logoStyle} src={logoUrl} />;
  }
  return (
    <View style={nameAreaStyle}>
      {companyName ? <Text style={nameStyle}>{companyName}</Text> : null}
    </View>
  );
}
