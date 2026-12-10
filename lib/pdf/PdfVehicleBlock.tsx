/**
 * Garage sector: the vehicle a quote or an invoice is for, printed under the issuer / client cards — registration
 * plate, make and model, VIN, mileage and first registration (only the known values). Nothing is printed without a
 * vehicle, so the documents of other trades are unchanged.
 */
import { StyleSheet, Text, View } from '@react-pdf/renderer';

import { formatMileage, hasVehicleDetails, type VehicleSnapshot } from '@/lib/vehicles/format';

const LABELS = {
  en: { title: 'Vehicle', plate: 'Registration', makeModel: 'Make / model', vin: 'VIN', mileage: 'Mileage', firstRegistration: 'First registration' },
  fr: { title: 'Véhicule', plate: 'Immatriculation', makeModel: 'Marque / modèle', vin: 'N° de châssis (VIN)', mileage: 'Kilométrage', firstRegistration: '1re immatriculation' },
} as const;

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginBottom: 10,
  },
  title: {
    fontSize: 8,
    fontWeight: 700,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: '#475569',
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 18,
    rowGap: 3,
  },
  cell: {
    minWidth: 70,
  },
  label: {
    fontSize: 7,
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  value: {
    fontSize: 9.5,
    color: '#0f172a',
    marginTop: 1,
  },
  plate: {
    fontSize: 10.5,
    fontWeight: 700,
    color: '#0f172a',
    marginTop: 1,
  },
});

function formatMonthYear(value: string | Date | null | undefined, locale: 'en' | 'fr'): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', { month: '2-digit', year: 'numeric', timeZone: 'Europe/Luxembourg' });
}

export function PdfVehicleBlock({ vehicle, locale }: { vehicle?: VehicleSnapshot | null; locale: 'en' | 'fr' }) {
  if (!hasVehicleDetails(vehicle)) return null;
  const t = LABELS[locale];
  const makeModel = [vehicle.make, vehicle.model].filter((part) => part && part.trim()).join(' ');
  const cells: Array<{ label: string; value: string; strong?: boolean }> = [
    { label: t.plate, value: vehicle.plate ?? '', strong: true },
    { label: t.makeModel, value: makeModel },
    { label: t.vin, value: vehicle.vin ?? '' },
    // The PDF's standard font has no narrow no-break space (fr thousands separator): use a no-break space.
    { label: t.mileage, value: formatMileage(vehicle.mileageKm, locale).replace(/\u202f/g, '\u00a0') },
    { label: t.firstRegistration, value: formatMonthYear(vehicle.firstRegistration, locale) },
  ].filter((cell) => cell.value);
  return (
    <View style={styles.box} wrap={false}>
      <Text style={styles.title}>{t.title}</Text>
      <View style={styles.row}>
        {cells.map((cell) => (
          <View key={cell.label} style={styles.cell}>
            <Text style={styles.label}>{cell.label}</Text>
            <Text style={cell.strong ? styles.plate : styles.value}>{cell.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
