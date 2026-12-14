// 🐾 كتالوج حيوانات المتجر — مصدر أسعار وأسماء الحيوانات (الخادم هو المرجع الوحيد للأسعار)
const PETS = [
  { id: 'dog',     emoji: '🐶', nameAr: 'كلب',       nameEn: 'Dog',     price: 1000 },
  { id: 'cat',     emoji: '🐱', nameAr: 'قطة',       nameEn: 'Cat',     price: 1000 },
  { id: 'rabbit',  emoji: '🐰', nameAr: 'أرنب',      nameEn: 'Rabbit',  price: 1500 },
  { id: 'frog',    emoji: '🐸', nameAr: 'ضفدع',      nameEn: 'Frog',    price: 1500 },
  { id: 'fox',     emoji: '🦊', nameAr: 'ثعلب',      nameEn: 'Fox',     price: 2500 },
  { id: 'owl',     emoji: '🦉', nameAr: 'بومة',      nameEn: 'Owl',     price: 4000 },
  { id: 'panda',   emoji: '🐼', nameAr: 'باندا',     nameEn: 'Panda',   price: 5000 },
  { id: 'wolf',    emoji: '🐺', nameAr: 'ذئب',       nameEn: 'Wolf',    price: 5000 },
  { id: 'lion',    emoji: '🦁', nameAr: 'أسد',       nameEn: 'Lion',    price: 10000 },
  { id: 'unicorn', emoji: '🦄', nameAr: 'يونيكورن',  nameEn: 'Unicorn', price: 15000 },
  { id: 'dragon',  emoji: '🐲', nameAr: 'تنين',      nameEn: 'Dragon',  price: 25000 },
  { id: 'phoenix', emoji: '🔥', nameAr: 'عنقاء',     nameEn: 'Phoenix', price: 50000 },
];

const PET_BY_ID = Object.fromEntries(PETS.map(p => [p.id, p]));

module.exports = { PETS, PET_BY_ID };
