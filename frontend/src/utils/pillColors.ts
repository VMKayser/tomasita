export function getBoxSwatchClass(description: string): string {
  const norm = (description || '').toLowerCase();
  if (norm.includes('azul')) return 'pill-swatch-blue';
  if (norm.includes('verde')) return 'pill-swatch-green';
  if (norm.includes('naranja')) return 'pill-swatch-orange';
  if (norm.includes('roja') || norm.includes('rojo')) return 'pill-swatch-red';
  if (norm.includes('morada') || norm.includes('violeta')) return 'pill-swatch-purple';
  return 'pill-swatch-default';
}
