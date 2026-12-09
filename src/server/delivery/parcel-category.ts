/**
 * The kind of parcel a shop sends, in the words hyperlocal partners ask for (Shiprocket Quick's
 * `category_name` accepts only: Electronics, Clothes, Medicines, Food, Documents, Groceries, Others).
 * Read from the shop type; anything not listed is "Others". Pure.
 */
import type { ShopTypeKey } from "@/lib/shop-types";

export const PARCEL_CATEGORIES = ["Electronics", "Clothes", "Medicines", "Food", "Documents", "Groceries", "Others"] as const;
export type ParcelCategory = (typeof PARCEL_CATEGORIES)[number];

const BY_SHOP_TYPE: Partial<Record<ShopTypeKey, ParcelCategory>> = {
  GROCERY_KIRANA: "Groceries",
  SUPERMARKET: "Groceries",
  CONVENIENCE_STORE: "Groceries",
  FRUIT_VEGETABLE: "Groceries",
  DAIRY: "Groceries",
  WHOLESALE_STORE: "Groceries",
  BAKERY: "Food",
  MEAT_SHOP: "Food",
  SWEET_SHOP: "Food",
  RESTAURANT: "Food",
  FAST_FOOD: "Food",
  CAFE: "Food",
  PHARMACY: "Medicines",
  MEDICAL_EQUIPMENT: "Medicines",
  CLOTHING_STORE: "Clothes",
  FOOTWEAR_STORE: "Clothes",
  MOBILE_PHONE_STORE: "Electronics",
  ELECTRONICS_STORE: "Electronics",
  COMPUTER_STORE: "Electronics",
  HOME_APPLIANCE_STORE: "Electronics",
  MOBILE_ELECTRONICS_REPAIR: "Electronics",
  PRINTING_PHOTOCOPY: "Documents",
  STATIONERY_STORE: "Documents",
};

export function parcelCategoryForShopType(shopType: string | null | undefined): ParcelCategory {
  return (shopType && BY_SHOP_TYPE[shopType as ShopTypeKey]) || "Others";
}
