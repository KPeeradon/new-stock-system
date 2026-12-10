export type Category = { id: number; name: string };

export type ProductRow = {
  id: number;
  sku: string;
  name: string;
  barcode: string | null;
  categoryId: number | null;
  unit: string;
  costSatang: number;
  priceSatang: number;
  reorderPoint: number;
  isActive: boolean;
  onHand: number;
};
