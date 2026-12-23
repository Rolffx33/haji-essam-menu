// Default menu, taken from the restaurant's online menu.
// hall = صالة price, takeaway = سفري price (IQD). Editable in Settings.
export const DEFAULT_MENU = {
  categories: [
    { id: 'kebab', name: 'الكباب' },
    { id: 'drinks', name: 'المشروبات' },
  ],
  items: [
    { id: 'shish', cat: 'kebab', name: 'شيش كباب', en: 'Shish Kebab', hall: 2500, takeaway: 2500, img: 'img/shish-kebab.webp', on: true },
    { id: 'nus', cat: 'kebab', name: 'نص كباب', en: 'Half Kebab', hall: 5000, takeaway: 5000, img: 'img/nus-kebab.webp', on: true },
    { id: 'muhayyar', cat: 'kebab', name: 'محير كباب', en: 'Muhayyar Kebab', hall: 7500, takeaway: 7500, img: 'img/muhayyar-kebab.webp', on: true },
    { id: 'nafar', cat: 'kebab', name: 'نفر كباب', en: 'Kebab Portion', hall: 10000, takeaway: 10000, img: 'img/nafar-kebab.webp', on: true },
    { id: 'nuskilo', cat: 'kebab', name: 'نص كيلو كباب', en: 'Half Kilo Kebab', hall: 15000, takeaway: 12000, img: 'img/nus-kilo-kebab.webp', on: true },
    { id: 'kilo', cat: 'kebab', name: 'كيلو كباب', en: 'Kilo Kebab', hall: 30000, takeaway: 24000, img: 'img/kilo-kebab.webp', on: true },
    { id: 'shishkilo', cat: 'kebab', name: 'شيش على الكيلو', en: 'Shish with the Kilo', hall: 2000, takeaway: 2000, img: 'img/shish-kebab.webp', on: true },
    { id: 'laban', cat: 'drinks', name: 'لبن', en: 'Laban', hall: 500, takeaway: 500, img: 'img/laban.webp', on: true },
  ],
};

// Items added in later versions: put into menus already saved on a device (once).
export const MENU_ADDITIONS = [{ rev: 2, id: 'shishkilo', after: 'kilo' }];

export const TABLES = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'];

export const DEFAULT_SETTINGS = {
  name: 'حجي عصام',
  tagline: 'كباب على الفحم',
  phone: '0783 059 9955',
  address: 'الأنبار · هيت — السوق القديم',
  footer: 'شكراً لزيارتكم',
  paper: 50, // mm: 50, 58 or 80
  media: 'roll', // 'roll' (continuous) or 'label' (labels with gaps) — Phomemo printers
  offset: 0, // mm, shifts the print left/right
  frame: true, // Sadu band around the receipt
  receiptImages: true, // dish pictures next to each item on the receipt
  density: 10, // 1-15, Phomemo darkness
  autoLock: 30, // minutes, 0 = never
};
