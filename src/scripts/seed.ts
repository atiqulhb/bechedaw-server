/* eslint-disable no-console */
import { ObjectId } from 'mongodb';
import { closeDb, COLLECTIONS, collection, connectDb } from '../config/database.js';
import { env } from '../config/env.js';
import { ensureIndexes } from '../config/indexes.js';
import type {
  CategoryDoc,
  ContactMessageDoc,
  ListingDoc,
  NotificationDoc,
  OrderDoc,
  PaymentDoc,
  ReviewDoc,
  SellerApplicationDoc,
} from '../types.js';
import { newId } from '../utils/http.js';

const img = (id: string, w = 1400) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&q=80`;

const IMAGES = {
  phone1: img('1511707171634-5f897ff02aa9'),
  phone2: img('1592750475338-74b7b21085ab'),
  laptop: img('1496181133206-80ce9b88a853'),
  headphones: img('1505740420928-5e560c06d30e'),
  camera: img('1516035069371-29a1b244cc32'),
  tv: img('1593359677879-a4bb92f829d1'),
  console: img('1606144042614-b2417e99c4e3'),
  sofa: img('1555041469-a586c61ea9bc'),
  desk: img('1518455027359-f3f8164ba6bd'),
  armchair: img('1567538096630-e0c55bd6374c'),
  bookshelf: img('1594620302200-9a762244a156'),
  bicycle: img('1485965120184-e220f721d03e'),
  motorcycle: img('1558981806-ec527fa84c39'),
  books: img('1512820790803-83ca734da794'),
  jacket: img('1551028719-00167b16eac5'),
  sneaker: img('1542291026-7eec264c27ff'),
  watch: img('1523275335684-37898b6baf30'),
  kitchen: img('1556911220-bff31c812dba'),
  guitar: img('1510915361894-db8b60106cb1'),
  tablet: img('1544244015-0df4b3ffc6b0'),
  ceramics: img('1610701596007-11502861dcfa'),
  library: img('1507842217343-583bb7270b66'),
  office: img('1497215728101-856f4ea42174'),
  chair: img('1586023492125-27b2c045efd7'),
  fryer: img('1585515320310-259814833e62'),
} as const;

const avatar = (name: string, background = '1F4D3A') =>
  `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=${background}&color=F7F1E5&size=256&bold=true`;

function daysAgo(days: number, hour = 11): Date {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  date.setUTCHours(hour, 15, 0, 0);
  return date;
}

function datePlus(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}

interface SeedUser {
  key: string;
  name: string;
  email: string;
  password: string;
  signupRole: 'user' | 'seller';
  role: 'admin' | 'user' | 'seller';
  sellerStatus: null | 'pending' | 'approved' | 'rejected';
  image: string;
  phone?: string;
  address?: string;
  businessName?: string;
  businessDescription?: string;
  createdAt: Date;
}

const demoUsers: SeedUser[] = [
  {
    key: 'admin',
    name: 'Ayesha Rahman',
    email: process.env.SEED_ADMIN_EMAIL || 'admin@bechedaw.com',
    password: process.env.SEED_ADMIN_PASSWORD || 'Admin@1234',
    signupRole: 'user',
    role: 'admin',
    sellerStatus: null,
    image: avatar('Ayesha Rahman', '1F4D3A'),
    phone: '+8801711000100',
    address: 'Level 4, House 12, Road 5, Dhanmondi, Dhaka 1205',
    createdAt: daysAgo(200),
  },
  {
    key: 'seller',
    name: 'Rafiul Hasan',
    email: process.env.SEED_SELLER_EMAIL || 'seller@bechedaw.com',
    password: process.env.SEED_SELLER_PASSWORD || 'Seller@1234',
    signupRole: 'seller',
    role: 'seller',
    sellerStatus: 'approved',
    image: avatar('Rafiul Hasan', 'B4532A'),
    phone: '+8801711000101',
    address: 'House 42, Road 12, Dhanmondi, Dhaka 1209',
    businessName: 'Nokshi Electronics & Finds',
    businessDescription:
      'Carefully tested pre-owned electronics, books and home goods from a smoke-free home in Dhanmondi. Every flaw is photographed and described honestly.',
    createdAt: daysAgo(155),
  },
  {
    key: 'seller2',
    name: 'Farzana Karim',
    email: process.env.SEED_SELLER2_EMAIL || 'seller2@bechedaw.com',
    password: process.env.SEED_SELLER2_PASSWORD || 'Seller2@1234',
    signupRole: 'seller',
    role: 'seller',
    sellerStatus: 'approved',
    image: avatar('Farzana Karim', '7A4E2D'),
    phone: '+8801711000102',
    address: 'Apartment 5B, Road 27, Gulshan 1, Dhaka 1212',
    businessName: 'Adarsha Home & Hobby',
    businessDescription:
      'Curated furniture, decor and hobby gear for small Dhaka apartments. We refurbish gently used pieces and share measurements before every sale.',
    createdAt: daysAgo(132),
  },
  {
    key: 'buyer',
    name: 'Sadia Islam',
    email: process.env.SEED_BUYER_EMAIL || 'buyer@bechedaw.com',
    password: process.env.SEED_BUYER_PASSWORD || 'Buyer@1234',
    signupRole: 'user',
    role: 'user',
    sellerStatus: null,
    image: avatar('Sadia Islam', '2F6F8F'),
    phone: '+8801811223344',
    address: 'Flat 3A, House 9, Road 2, Dhanmondi, Dhaka 1205',
    createdAt: daysAgo(98),
  },
  {
    key: 'buyer2',
    name: 'Nusrat Jahan',
    email: process.env.SEED_BUYER2_EMAIL || 'buyer2@bechedaw.com',
    password: process.env.SEED_BUYER2_PASSWORD || 'Buyer2@1234',
    signupRole: 'user',
    role: 'user',
    sellerStatus: null,
    image: avatar('Nusrat Jahan', '8A5A9E'),
    phone: '+8801811223355',
    address: 'House 18, Sector 7, Uttara, Dhaka 1230',
    createdAt: daysAgo(74),
  },
  {
    key: 'buyer3',
    name: 'Tanvir Ahmed',
    email: process.env.SEED_BUYER3_EMAIL || 'buyer3@bechedaw.com',
    password: process.env.SEED_BUYER3_PASSWORD || 'Buyer3@1234',
    signupRole: 'user',
    role: 'user',
    sellerStatus: 'rejected',
    image: avatar('Tanvir Ahmed', '3B6E5A'),
    phone: '+8801811223366',
    address: 'Road 2, Khulshi, Chattogram 4225',
    createdAt: daysAgo(52),
  },
  {
    key: 'pending',
    name: 'Mahin Chowdhury',
    email: process.env.SEED_PENDING_EMAIL || 'pending@bechedaw.com',
    password: process.env.SEED_PENDING_PASSWORD || 'Pending@1234',
    signupRole: 'seller',
    role: 'seller',
    sellerStatus: 'pending',
    image: avatar('Mahin Chowdhury', 'A1622E'),
    phone: '+8801811223377',
    address: 'House 7, Road 14, Banani, Dhaka 1213',
    businessName: "Mahin's Gadget Garage",
    businessDescription:
      'I repair and resell phones, tablets and accessories from my home workshop in Banani. I am applying to reach more local buyers.',
    createdAt: daysAgo(3),
  },
];

async function ensureDemoUser(user: SeedUser, existingIds: Map<string, ObjectId>) {
  const clientUrl = env.CLIENT_URL;
  const existing = await collection<any>(COLLECTIONS.users).findOne({ email: user.email.toLowerCase() });
  if (existing) {
    existingIds.set(user.key, existing._id as ObjectId);
  } else {
    let response: Response | null = null;
    for (let attempt = 1; attempt <= 5; attempt++) {
      response = await fetch(`${clientUrl}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: clientUrl },
        body: JSON.stringify({
          name: user.name,
          email: user.email.toLowerCase(),
          password: user.password,
          image: user.image,
          role: user.signupRole,
        }),
      });
      if (response.status !== 429 || attempt === 5) break;
      const retryAfter = Number(response.headers.get('retry-after')) || 12;
      console.log(`  … rate-limited signing up ${user.email}, waiting ${retryAfter}s before retry (${attempt}/4)...`);
      await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
    }
    if (!response || !response.ok) {
      const body = response ? await response.text() : 'no response';
      throw new Error(
        `Could not sign up ${user.email} through BetterAuth at ${clientUrl}. Is the client running? Response: ${body}`,
      );
    }
    const created = await collection<any>(COLLECTIONS.users).findOne({ email: user.email.toLowerCase() });
    if (!created) throw new Error(`Sign-up for ${user.email} succeeded but the user document was not found.`);
    existingIds.set(user.key, created._id as ObjectId);
  }

  const id = existingIds.get(user.key)!;
  await collection<any>(COLLECTIONS.users).updateOne(
    { _id: id },
    {
      $set: {
        name: user.name,
        image: user.image,
        role: user.role,
        sellerStatus: user.sellerStatus,
        phone: user.phone ?? '',
        address: user.address ?? '',
        businessName: user.businessName ?? '',
        businessDescription: user.businessDescription ?? '',
        isBanned: false,
        wishlist: [],
        emailVerified: true,
        createdAt: user.createdAt,
        updatedAt: new Date(),
      },
    },
  );
  return id.toHexString();
}

async function seed() {
  await connectDb();
  await ensureIndexes();

  console.log(`[seed] Signing in demo accounts via ${env.CLIENT_URL}/api/auth ...`);
  const userIds = new Map<string, ObjectId>();
  for (const user of demoUsers) {
    await ensureDemoUser(user, userIds);
    console.log(`  ✓ ${user.email} (${user.role}${user.sellerStatus ? `, ${user.sellerStatus}` : ''})`);
  }
  const id = (key: string) => userIds.get(key)!.toHexString();

  const colls = {
    categories: collection<CategoryDoc>(COLLECTIONS.categories),
    listings: collection<ListingDoc>(COLLECTIONS.listings),
    orders: collection<OrderDoc>(COLLECTIONS.orders),
    payments: collection<PaymentDoc>(COLLECTIONS.payments),
    reviews: collection<ReviewDoc>(COLLECTIONS.reviews),
    applications: collection<SellerApplicationDoc>(COLLECTIONS.sellerApplications),
    notifications: collection<NotificationDoc>(COLLECTIONS.notifications),
    messages: collection<ContactMessageDoc>(COLLECTIONS.contactMessages),
  };

  await Promise.all([
    colls.categories.deleteMany({}),
    colls.listings.deleteMany({}),
    colls.orders.deleteMany({}),
    colls.payments.deleteMany({}),
    colls.reviews.deleteMany({}),
    colls.applications.deleteMany({}),
    colls.notifications.deleteMany({}),
    colls.messages.deleteMany({}),
  ]);

  // Clear wishlists before re-seeding.
  await collection<any>(COLLECTIONS.users).updateMany({}, { $set: { wishlist: [] } });

  /* -------------------------------- Categories ------------------------------ */
  const categories: CategoryDoc[] = [
    {
      _id: 'electronics',
      name: 'Electronics',
      slug: 'electronics',
      description: 'Phones, laptops, cameras, audio and everything powered by a charger.',
      image: IMAGES.laptop,
      isActive: true,
      createdAt: daysAgo(200),
      updatedAt: daysAgo(200),
    },
    {
      _id: 'furniture',
      name: 'Furniture',
      slug: 'furniture',
      description: 'Sofas, desks, chairs and storage that make a house feel like home.',
      image: IMAGES.sofa,
      isActive: true,
      createdAt: daysAgo(200),
      updatedAt: daysAgo(200),
    },
    {
      _id: 'vehicles',
      name: 'Vehicles',
      slug: 'vehicles',
      description: 'Bicycles, motorcycles and well-maintained rides ready for the road.',
      image: IMAGES.motorcycle,
      isActive: true,
      createdAt: daysAgo(200),
      updatedAt: daysAgo(200),
    },
    {
      _id: 'books',
      name: 'Books',
      slug: 'books',
      description: 'Pre-loved novels, textbooks and starter-kit bundles for every shelf.',
      image: IMAGES.books,
      isActive: true,
      createdAt: daysAgo(200),
      updatedAt: daysAgo(200),
    },
    {
      _id: 'fashion',
      name: 'Fashion',
      slug: 'fashion',
      description: 'Jackets, footwear, watches and accessories with plenty of life left.',
      image: IMAGES.jacket,
      isActive: true,
      createdAt: daysAgo(200),
      updatedAt: daysAgo(200),
    },
    {
      _id: 'home-appliances',
      name: 'Home Appliances',
      slug: 'home-appliances',
      description: 'Kitchen and home helpers that are clean, tested and ready to plug in.',
      image: IMAGES.fryer,
      isActive: true,
      createdAt: daysAgo(200),
      updatedAt: daysAgo(200),
    },
    {
      _id: 'sports-outdoors',
      name: 'Sports & Outdoors',
      slug: 'sports-outdoors',
      description: 'Bikes, fitness gear and outdoor essentials for active days.',
      image: IMAGES.bicycle,
      isActive: true,
      createdAt: daysAgo(200),
      updatedAt: daysAgo(200),
    },
    {
      _id: 'hobbies-music',
      name: 'Hobbies & Music',
      slug: 'hobbies-music',
      description: 'Instruments, art supplies and hobby gear for your next creative project.',
      image: IMAGES.guitar,
      isActive: true,
      createdAt: daysAgo(200),
      updatedAt: daysAgo(200),
    },
  ];
  await colls.categories.insertMany(categories);

  /* --------------------------------- Listings ------------------------------- */
  type SeedListing = Omit<ListingDoc, '_id' | 'createdAt' | 'updatedAt' | 'isDeleted' | 'reservedByOrderId' | 'reservedUntil'> & {
    _key: string;
    daysOld: number;
    status: ListingDoc['status'];
  };

  const activeListings: SeedListing[] = [
    {
      _key: 'iphone11',
      title: 'Apple iPhone 11 64GB — Used, Battery 87%',
      description:
        'Well-loved iPhone 11 in black, used carefully for two years with a case and screen protector from day one. Battery health is 87%, Face ID and both cameras work perfectly. Comes with a working 20W charger and a clear case. There is a tiny hairline scratch on the back glass near the camera (shown in photos) but the screen is flawless.',
      images: [IMAGES.phone1, IMAGES.phone2],
      price: 28500,
      categoryId: 'electronics',
      condition: 'used',
      location: 'Dhanmondi, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: true,
      views: 412,
      daysOld: 5,
    },
    {
      _key: 'iphone13',
      title: 'Apple iPhone 13 128GB — Like New with Box',
      description:
        'iPhone 13 in midnight, 128GB, bought new eight months ago and kept as a backup phone. Battery health 96%, no scratches or dents, always used with a case. Includes the original box, unused cable and a Spigen case. Open to meeting at a public place in Gulshan for inspection.',
      images: [IMAGES.phone2, IMAGES.phone1],
      price: 56000,
      categoryId: 'electronics',
      condition: 'like-new',
      location: 'Gulshan, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 238,
      daysOld: 3,
    },
    {
      _key: 'laptop',
      title: 'Dell XPS 13 9310 Laptop — i7, 16GB RAM, 512GB SSD',
      description:
        'Compact 13-inch ultrabook with an 11th-gen Intel Core i7, 16GB RAM and a 512GB NVMe SSD. Perfect for development, design and online classes. The OLED display is bright with no dead pixels; the battery lasts around 5–6 hours on balanced mode. Fresh Windows 11 install, original 45W charger included. Minor shine on the trackpad from use.',
      images: [IMAGES.laptop, IMAGES.desk],
      price: 68500,
      categoryId: 'electronics',
      condition: 'used',
      location: 'Banani, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: true,
      views: 587,
      daysOld: 7,
    },
    {
      _key: 'headphones',
      title: 'Sony WH-1000XM4 Noise-Cancelling Headphones',
      description:
        'Industry-leading noise cancellation with a genuinely excellent battery — around 28 hours per charge. Ear pads were replaced with genuine Sony pads three months ago and are in great shape. Comes with the original hard case, airplane adapter and USB-C cable. No cracks, hinges are tight, and Bluetooth pairing works flawlessly.',
      images: [IMAGES.headphones],
      price: 19500,
      categoryId: 'electronics',
      condition: 'like-new',
      location: 'Uttara, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: true,
      views: 331,
      daysOld: 2,
    },
    {
      _key: 'camera',
      title: 'Canon EOS 200D DSLR with 18–55mm Kit Lens',
      description:
        'Great beginner DSLR with a clean 24MP APS-C sensor and a working 18–55mm STM kit lens. Shutter count is around 9,800 — barely broken in. The camera has lived in a dry cabinet and shows only light signs of use on the body. Includes original battery, charger, strap and a 32GB SD card. Point it at a bright window or come inspect the shots in person.',
      images: [IMAGES.camera],
      price: 36000,
      categoryId: 'electronics',
      condition: 'used',
      location: 'Khulshi, Chattogram',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 204,
      daysOld: 11,
    },
    {
      _key: 'tv',
      title: 'Samsung 43" Crystal UHD 4K Smart TV',
      description:
        'Crisp 4K picture with built-in Netflix, YouTube and Prime Video apps. Used in a child-free living room for 18 months and upgraded to a larger set during a sale. No dead pixels, no scratches on the panel, remote and stand are included. Local pickup only from Mirpur — please bring a friend to help carry it.',
      images: [IMAGES.tv],
      price: 32000,
      categoryId: 'electronics',
      condition: 'used',
      location: 'Mirpur, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 276,
      daysOld: 14,
    },
    {
      _key: 'ps5',
      title: 'PlayStation 5 Slim Disc Edition with 2 Controllers',
      description:
        'PS5 Slim with the disc drive, bought six months ago from an authorised retailer. Comes with two DualSense controllers (white and black) and the original box. Controllers have no stick drift and all ports work. Selling because I am moving abroad. One game of your choice from my shelf can be included for free.',
      images: [IMAGES.console],
      price: 54000,
      categoryId: 'electronics',
      condition: 'like-new',
      location: 'Bashundhara R/A, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 489,
      daysOld: 1,
    },
    {
      _key: 'sofa',
      title: 'Emerald Green 3-Seater Fabric Sofa',
      description:
        'A roomy three-seater in emerald green woven fabric with solid wood legs. Professionally dry-cleaned last month; cushions are firm with no sagging. One small scuff on the lower back panel that is hidden against the wall. Measures 84" wide × 35" deep × 33" high. Buyer arranges pickup from Mohammadpur; I can help load it into a covered van.',
      images: [IMAGES.sofa, IMAGES.chair],
      price: 24000,
      categoryId: 'furniture',
      condition: 'used',
      location: 'Mohammadpur, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: true,
      views: 367,
      daysOld: 6,
    },
    {
      _key: 'desk',
      title: 'White Study Desk with Shelves — 120cm',
      description:
        'Sturdy white study desk with a built-in shelf and cable tidy, ideal for a laptop and a monitor. The top has a few faint pencil marks and one small chip at the back edge. All fittings are tight; assembly instructions included. Desk only — the chair and monitor in the photo are props. Easy to dismantle for transport.',
      images: [IMAGES.desk],
      price: 9800,
      categoryId: 'furniture',
      condition: 'used',
      location: 'Sylhet',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 150,
      daysOld: 16,
    },
    {
      _key: 'armchair',
      title: 'Cream Tufted Accent Armchair with Wooden Legs',
      description:
        'A cosy button-tufted accent chair upholstered in cream linen-blend fabric. The foam is springy and the wooden legs are in excellent condition. It has been in a guest room and barely used. The cover is not removable, so spot-clean only. A lovely reading corner piece for a bedroom or small living room.',
      images: [IMAGES.armchair],
      price: 12500,
      categoryId: 'furniture',
      condition: 'like-new',
      location: 'Khulna',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 118,
      daysOld: 13,
    },
    {
      _key: 'bookshelf',
      title: 'Tall Wooden Bookshelf — 6 Shelves, Refurbished',
      description:
        'A tall, slim bookshelf (180cm × 70cm × 30cm) that we stripped, sanded and finished with a matte walnut stain. Holds roughly 180 paperbacks. One shelf has a repaired hairline crack at the back edge — fully stable and not visible from the front. Wall-anchor strap included for safety. Perfect for a reading corner or home office.',
      images: [IMAGES.bookshelf, IMAGES.library],
      price: 7500,
      categoryId: 'furniture',
      condition: 'refurbished',
      location: 'Rajshahi',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 96,
      daysOld: 19,
    },
    {
      _key: 'bicycle',
      title: 'Single-Speed City Road Bicycle — Lightweight Steel Frame',
      description:
        "Clean, simple single-speed bicycle with a lightweight steel frame, new brake pads and fresh tyres. Rides smoothly on Dhaka's flat roads and is easy to carry up stairs. The frame shows a few paint chips on the chainstay. Fits riders from about 5'6\" to 6'0\". Includes a bell and a bottle cage; pickup from Uttara.",
      images: [IMAGES.bicycle],
      price: 16500,
      categoryId: 'sports-outdoors',
      condition: 'used',
      location: 'Uttara, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: true,
      views: 301,
      daysOld: 4,
    },
    {
      _key: 'motorcycle',
      title: 'Yamaha FZS V3 Motorcycle — 2021, Single Owner',
      description:
        'Dark matte motorcycle with about 14,200 km on the odometer, serviced every 2,000 km at an authorised Yamaha workshop. Registration, tax token and insurance papers are current and ready to transfer. New battery fitted two months ago. Minor scratch on the right side panel from a parking scrape. Serious buyers can inspect and test-ride in Chattogram.',
      images: [IMAGES.motorcycle],
      price: 145000,
      categoryId: 'vehicles',
      condition: 'used',
      location: 'Khulshi, Chattogram',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 522,
      daysOld: 9,
    },
    {
      _key: 'books',
      title: 'Startup & Design Book Bundle — 7 Paperbacks',
      description:
        'Seven popular business and design paperbacks in good reading condition: Zero to One, Hooked, The Lean Startup, Value Proposition Design, The Design of Everyday Things and two more titles shown. Minimal notes in pencil in two books. All covers and bindings are intact. A great starter shelf for anyone interested in product and startups.',
      images: [IMAGES.books],
      price: 2200,
      categoryId: 'books',
      condition: 'used',
      location: 'Dhanmondi, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 87,
      daysOld: 8,
    },
    {
      _key: 'jacket',
      title: 'Classic Black Leather Biker Jacket — Size L',
      description:
        'Genuine black leather jacket with silver zips and quilted shoulders. Size Large, fits a 40–42" chest. Soft, broken-in leather with no peeling or tears; the zip pulls smoothly. Worn for two winter seasons and stored on a wide hanger. This is a weighty, well-made jacket that looks better with age.',
      images: [IMAGES.jacket],
      price: 4500,
      categoryId: 'fashion',
      condition: 'like-new',
      location: 'Gulshan, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 141,
      daysOld: 12,
    },
    {
      _key: 'sneaker',
      title: 'Nike Red Running Shoes — UK Size 9',
      description:
        'Lightweight red Nike running shoes with a breathable mesh upper and responsive foam. Used for about 60 km of morning walks, mostly on a treadmill, so the tread is still in excellent shape. Cleaned and deodorised inside. There is slight creasing at the toe box. Comes with the original box (a little worn).',
      images: [IMAGES.sneaker],
      price: 5200,
      categoryId: 'fashion',
      condition: 'used',
      location: 'Khulshi, Chattogram',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 163,
      daysOld: 10,
    },
    {
      _key: 'smartwatch',
      title: 'White Minimal Smartwatch — Like New',
      description:
        'Sleek white smartwatch with a bright colour display, heart-rate tracking and 7-day battery life. A gift that was worn only a handful of times because the size was not right. The silicone strap is spotless and the charger is included. Pairs with both Android and iOS; notifications and calls work well.',
      images: [IMAGES.watch],
      price: 12500,
      categoryId: 'fashion',
      condition: 'like-new',
      location: 'Sylhet',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 173,
      daysOld: 21,
    },
    {
      _key: 'fryer',
      title: '4.5L Glass Air Fryer — Like New in Box',
      description:
        'Clear glass 4.5-litre air fryer with digital touch controls and eight presets. Used fewer than ten times; the basket and crisper plate are spotless and fully de-scaled. Comes with the original box, manual and a recipe booklet. Great for quick evening snacks without heating a whole oven. Pickup from Cox\'s Bazar town or I can hand it to a courier you arrange.',
      images: [IMAGES.fryer],
      price: 8900,
      categoryId: 'home-appliances',
      condition: 'like-new',
      location: "Cox's Bazar",
      sellerId: id('seller'),
      status: 'active',
      isFeatured: false,
      views: 72,
      daysOld: 15,
    },
    {
      _key: 'guitar',
      title: 'Yamaha F310 Acoustic Guitar with Padded Bag',
      description:
        'The classic beginner-friendly Yamaha F310 dreadnought in natural finish. Set up recently with fresh strings and low action — comfortable for new players. A small cosmetic dent on the lower side is shown up close in the photo; no cracks and the neck is straight. Includes a padded gig bag, three picks and a clip-on tuner.',
      images: [IMAGES.guitar],
      price: 13500,
      categoryId: 'hobbies-music',
      condition: 'used',
      location: 'Dhanmondi, Dhaka',
      sellerId: id('seller'),
      status: 'active',
      isFeatured: true,
      views: 229,
      daysOld: 4,
    },
    {
      _key: 'loungechair',
      title: 'Mustard Accent Lounge Chair — Mid-Century Style',
      description:
        'A statement mustard-yellow lounge chair with tapered wooden legs. Bought for a styled shoot and moved into a home office afterwards; the fabric and frame remain in excellent condition. Supportive back and comfortable for long reading sessions. Measures 70cm wide × 80cm deep × 84cm high. Pickup from Gulshan.',
      images: [IMAGES.chair],
      price: 14500,
      categoryId: 'furniture',
      condition: 'like-new',
      location: 'Gulshan, Dhaka',
      sellerId: id('seller2'),
      status: 'active',
      isFeatured: false,
      views: 153,
      daysOld: 6,
    },
  ];

  const pendingListings: SeedListing[] = [
    {
      _key: 'tabletPending',
      title: 'Samsung Galaxy Tab S7 FE 128GB with S Pen',
      description:
        'Large 12.4-inch tablet with 128GB storage and the original S Pen. Used mainly for lecture notes and streaming; the screen is clean and the battery is still strong. Includes a dark green book cover and a 45W charger. Selling because I am switching to a laptop for coursework. Awaiting admin approval.',
      images: [IMAGES.tablet],
      price: 39000,
      categoryId: 'electronics',
      condition: 'like-new',
      location: 'Uttara, Dhaka',
      sellerId: id('seller2'),
      status: 'pending',
      isFeatured: false,
      views: 0,
      daysOld: 1,
    },
    {
      _key: 'deskPending',
      title: 'Minimal Oak Study Desk with Drawer — 110cm',
      description:
        'Compact oak-finish study desk with a single soft-close drawer and solid beech legs. Fits neatly beside a window and is sturdy enough for a monitor and laptop. Light hairline scratches on the desktop were touched up with wax. Pickup from Banani. Awaiting admin approval.',
      images: [IMAGES.office],
      price: 11000,
      categoryId: 'furniture',
      condition: 'used',
      location: 'Banani, Dhaka',
      sellerId: id('seller2'),
      status: 'pending',
      isFeatured: false,
      views: 0,
      daysOld: 0,
    },
  ];

  // Sold listings are used by seeded paid orders and are not shown in public browsing.
  type SoldSeed = {
    _key: string;
    title: string;
    description: string;
    image: string;
    price: number;
    categoryId: string;
    condition: ListingDoc['condition'];
    location: string;
    sellerKey: string;
    daysOld: number;
    views: number;
  };
  const soldListings: SoldSeed[] = [
    {
      _key: 'soldSpeaker',
      title: 'Bose SoundLink Flex Portable Speaker',
      description: 'Waterproof portable Bluetooth speaker with a rich, room-filling sound and 12-hour battery. Sold with the original USB-C cable and box.',
      image: IMAGES.headphones,
      price: 11500,
      categoryId: 'electronics',
      condition: 'used',
      location: 'Gulshan, Dhaka',
      sellerKey: 'seller2',
      daysOld: 112,
      views: 611,
    },
    {
      _key: 'soldReadingChair',
      title: 'IKEA Poäng Reading Chair with Cushion',
      description: 'Bentwood reading chair with a freshly dry-cleaned cushion. Gentle rocking motion and a compact footprint for small flats.',
      image: IMAGES.armchair,
      price: 8500,
      categoryId: 'furniture',
      condition: 'used',
      location: 'Dhanmondi, Dhaka',
      sellerKey: 'seller',
      daysOld: 86,
      views: 443,
    },
    {
      _key: 'soldWatch',
      title: 'Casio Vintage Digital Watch — Silver',
      description: 'Classic stainless-steel digital watch with a new battery fitted last month. Light desk-use scratches on the clasp, keeps perfect time.',
      image: IMAGES.watch,
      price: 3200,
      categoryId: 'fashion',
      condition: 'used',
      location: 'Dhanmondi, Dhaka',
      sellerKey: 'seller',
      daysOld: 61,
      views: 289,
    },
    {
      _key: 'soldEarbuds',
      title: 'Bose QuietComfort Earbuds II',
      description: 'Excellent noise-cancelling earbuds with all three ear-tip sizes, charging case and cable included. Reset to factory settings before handover.',
      image: IMAGES.headphones,
      price: 13500,
      categoryId: 'electronics',
      condition: 'like-new',
      location: 'Dhanmondi, Dhaka',
      sellerKey: 'seller',
      daysOld: 31,
      views: 358,
    },
    {
      _key: 'soldLamp',
      title: 'Metal Bedside Lamp with Fabric Shade',
      description: 'Warm brass-finish bedside lamp with a linen shade. Rewired with a new switch and bulb. Small footprint, cosy glow.',
      image: IMAGES.chair,
      price: 2800,
      categoryId: 'furniture',
      condition: 'refurbished',
      location: 'Dhanmondi, Dhaka',
      sellerKey: 'seller',
      daysOld: 19,
      views: 131,
    },
    {
      _key: 'soldVase',
      title: 'Hand-painted Ceramic Vase Set of 3',
      description: 'Set of three hand-painted ceramic vases from a pottery studio in Dhamrai. One small glaze chip on the base of the smallest vase.',
      image: IMAGES.ceramics,
      price: 3500,
      categoryId: 'home-appliances',
      condition: 'like-new',
      location: 'Gulshan, Dhaka',
      sellerKey: 'seller2',
      daysOld: 10,
      views: 97,
    },
  ];

  const listingDocs: ListingDoc[] = [];
  const keyToListingId = new Map<string, string>();

  for (const item of [...activeListings, ...pendingListings]) {
    const createdAt = daysAgo(item.daysOld, 10);
    const doc: ListingDoc = {
      _id: newId(),
      title: item.title,
      description: item.description,
      images: item.images,
      price: item.price,
      categoryId: item.categoryId,
      condition: item.condition,
      location: item.location,
      sellerId: item.sellerId,
      status: item.status,
      isFeatured: item.isFeatured,
      views: item.views,
      isDeleted: false,
      reservedByOrderId: null,
      reservedUntil: null,
      createdAt,
      updatedAt: createdAt,
    };
    listingDocs.push(doc);
    keyToListingId.set(item._key, doc._id);
  }

  for (const item of soldListings) {
    const createdAt = daysAgo(item.daysOld, 9);
    const doc: ListingDoc = {
      _id: newId(),
      title: item.title,
      description: item.description,
      images: [item.image],
      price: item.price,
      categoryId: item.categoryId,
      condition: item.condition,
      location: item.location,
      sellerId: id(item.sellerKey),
      status: 'sold',
      isFeatured: false,
      views: item.views,
      isDeleted: false,
      reservedByOrderId: null,
      reservedUntil: null,
      createdAt,
      updatedAt: datePlus(createdAt, 24),
    };
    listingDocs.push(doc);
    keyToListingId.set(item._key, doc._id);
  }

  await colls.listings.insertMany(listingDocs);
  const listingByKey = new Map(listingDocs.map((doc) => [doc._id, doc]));
  const getListingId = (key: string) => keyToListingId.get(key)!;

  /* ---------------------------- Seller applications ------------------------- */
  const adminId = id('admin');
  const now = new Date();
  const applications: SellerApplicationDoc[] = [
    {
      _id: newId(),
      userId: id('seller'),
      businessName: 'Nokshi Electronics & Finds',
      businessDescription: demoUsers.find((user) => user.key === 'seller')!.businessDescription!,
      nidOrDocument: 'verified-demo-document',
      status: 'approved',
      reviewNote: 'Documents verified. Approved.',
      reviewedBy: adminId,
      reviewedAt: daysAgo(153),
      createdAt: daysAgo(154),
      updatedAt: daysAgo(153),
    },
    {
      _id: newId(),
      userId: id('seller2'),
      businessName: 'Adarsha Home & Hobby',
      businessDescription: demoUsers.find((user) => user.key === 'seller2')!.businessDescription!,
      nidOrDocument: 'verified-demo-document',
      status: 'approved',
      reviewNote: 'Approved after a short phone verification.',
      reviewedBy: adminId,
      reviewedAt: daysAgo(130),
      createdAt: daysAgo(131),
      updatedAt: daysAgo(130),
    },
    {
      _id: newId(),
      userId: id('pending'),
      businessName: "Mahin's Gadget Garage",
      businessDescription: demoUsers.find((user) => user.key === 'pending')!.businessDescription!,
      nidOrDocument: 'https://placehold.co/900x560/F7F1E5/1F4D3A?text=Sample+NID+Document+%28Demo%29',
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      createdAt: daysAgo(1, 15),
      updatedAt: daysAgo(1, 15),
    },
    {
      _id: newId(),
      userId: id('buyer3'),
      businessName: 'Tanvir Tech Trade',
      businessDescription: 'I wanted to sell refurbished laptops and accessories from Chattogram.',
      nidOrDocument: 'demo-rejected-document',
      status: 'rejected',
      reviewNote: 'The uploaded document was not clear enough to verify your identity. Please reapply with a legible copy of your NID.',
      reviewedBy: adminId,
      reviewedAt: daysAgo(25),
      createdAt: daysAgo(28),
      updatedAt: daysAgo(25),
    },
  ];
  await colls.applications.insertMany(applications);

  /* -------------------------- Sold orders & payments ------------------------ */
  type OrderSeed = {
    key: string;
    listingKey: string;
    buyerKey: string;
    status: OrderDoc['status'];
    createdDaysAgo: number;
    delivered?: boolean;
    shipped?: boolean;
  };
  const orderSeeds: OrderSeed[] = [
    { key: 'order1', listingKey: 'soldSpeaker', buyerKey: 'buyer2', status: 'delivered', createdDaysAgo: 110, shipped: true, delivered: true },
    { key: 'order2', listingKey: 'soldReadingChair', buyerKey: 'buyer3', status: 'delivered', createdDaysAgo: 84, shipped: true, delivered: true },
    { key: 'order3', listingKey: 'soldWatch', buyerKey: 'buyer', status: 'delivered', createdDaysAgo: 59, shipped: true, delivered: true },
    { key: 'order4', listingKey: 'soldEarbuds', buyerKey: 'buyer', status: 'confirmed', createdDaysAgo: 29 },
    { key: 'order5', listingKey: 'soldLamp', buyerKey: 'buyer2', status: 'shipped', createdDaysAgo: 17, shipped: true },
    { key: 'order6', listingKey: 'soldVase', buyerKey: 'buyer', status: 'confirmed', createdDaysAgo: 8 },
  ];

  const orders: OrderDoc[] = [];
  const payments: PaymentDoc[] = [];
  const keyToOrderId = new Map<string, string>();
  const userByKey = new Map(demoUsers.map((user) => [user.key, user]));

  orderSeeds.forEach((seedOrder, index) => {
    const listing = listingByKey.get(getListingId(seedOrder.listingKey))!;
    const buyer = userByKey.get(seedOrder.buyerKey)!;
    const sellerKey = soldListings.find((item) => item._key === seedOrder.listingKey)!.sellerKey;
    const seller = userByKey.get(sellerKey)!;
    const createdAt = daysAgo(seedOrder.createdDaysAgo, 12);
    const paidAt = datePlus(createdAt, 0.3);
    const orderId = newId();
    keyToOrderId.set(seedOrder.key, orderId);

    const order: OrderDoc = {
      _id: orderId,
      buyerId: buyer.key === seedOrder.buyerKey ? id(seedOrder.buyerKey) : '',
      sellerId: id(sellerKey),
      listingId: listing._id,
      amount: listing.price,
      currency: 'BDT',
      status: seedOrder.status,
      paymentStatus: 'paid',
      shippingAddress: {
        fullName: buyer.name,
        phone: buyer.phone ?? '+8801700000000',
        address: buyer.address ?? 'Dhaka, Bangladesh',
        city: listing.location.split(',').pop()?.trim() ?? 'Dhaka',
        note: '',
      },
      listingSnapshot: {
        title: listing.title,
        image: listing.images[0],
        condition: listing.condition,
        location: listing.location,
      },
      buyerSnapshot: { name: buyer.name, email: buyer.email, phone: buyer.phone ?? '' },
      sellerSnapshot: { name: seller.name, businessName: seller.businessName ?? '' },
      reservedUntil: null,
      checkoutSessionId: null,
      paidAt,
      shippedAt: seedOrder.shipped ? datePlus(paidAt, 18) : null,
      deliveredAt: seedOrder.delivered ? datePlus(paidAt, 66) : null,
      cancelledAt: null,
      refundedAt: null,
      createdAt,
      updatedAt: seedOrder.delivered ? datePlus(paidAt, 66) : paidAt,
    };
    orders.push(order);
    listing.updatedAt = order.updatedAt;

    payments.push({
      _id: newId(),
      orderId,
      transactionId: `BECH-SEED-${String(index + 1).padStart(4, '0')}`,
      providerSessionId: `cs_test_seed_${index + 1}`,
      providerPaymentIntentId: `seed_pi_${index + 1}`,
      amount: listing.price,
      currency: 'BDT',
      method: 'seed',
      status: 'paid',
      gatewayResponse: {
        seeded: true,
        paymentIntentId: `seed_pi_${index + 1}`,
        amountTotal: listing.price * 100,
        currency: 'bdt',
      },
      createdAt: paidAt,
      updatedAt: paidAt,
    });
  });

  await colls.orders.insertMany(orders);
  await colls.payments.insertMany(payments);

  /* --------------------------------- Reviews -------------------------------- */
  const deliveredOrders = orderSeeds.filter((seedOrder) => seedOrder.status === 'delivered');
  const reviewTexts: Record<string, { rating: number; comment: string }> = {
    order1: {
      rating: 5,
      comment:
        'The speaker arrived bubble-wrapped and sounded even better than I expected. Farzana apu answered every question before I paid and even followed up after delivery. A really trustworthy seller.',
    },
    order2: {
      rating: 5,
      comment:
        'Exactly as described — the cushion was freshly cleaned and the chair is so comfortable for late-night reading. Rafiul bhai helped me load it into my car. Would happily buy from Nokshi again.',
    },
    order3: {
      rating: 4,
      comment:
        'Lovely little watch and it keeps perfect time. There were a couple more desk scratches than I noticed in the photos, but the seller pointed them out when I asked. Honest description and quick handover in Dhanmondi.',
    },
  };

  const reviews: ReviewDoc[] = deliveredOrders.map((seedOrder) => {
    const order = orders.find((doc) => doc._id === keyToOrderId.get(seedOrder.key))!;
    const text = reviewTexts[seedOrder.key];
    const createdAt = datePlus(order.deliveredAt!, 20);
    return {
      _id: newId(),
      orderId: order._id,
      reviewerId: order.buyerId,
      sellerId: order.sellerId,
      listingId: order.listingId,
      rating: text.rating,
      comment: text.comment,
      createdAt,
      updatedAt: createdAt,
    };
  });
  await colls.reviews.insertMany(reviews);

  /* ------------------------------ Notifications ----------------------------- */
  const notifications: NotificationDoc[] = [
    {
      _id: newId(),
      userId: id('seller'),
      type: 'listing.approved',
      title: 'Your listing is live',
      message: '"Sony WH-1000XM4 Noise-Cancelling Headphones" has been approved and is now visible on Bechedaw.com.',
      link: '/dashboard/seller/listings',
      isRead: false,
      createdAt: daysAgo(2, 14),
    },
    {
      _id: newId(),
      userId: id('seller'),
      type: 'order.placed',
      title: 'New paid order received',
      message: '"Bose QuietComfort Earbuds II" was purchased. Prepare it for shipment from your sales page.',
      link: '/dashboard/seller/sales',
      isRead: false,
      createdAt: daysAgo(29, 12),
    },
    {
      _id: newId(),
      userId: id('seller'),
      type: 'review.received',
      title: 'New 5-star review',
      message: 'Tanvir Ahmed left feedback on "IKEA Poäng Reading Chair with Cushion".',
      link: '/dashboard/seller',
      isRead: true,
      createdAt: daysAgo(81, 16),
    },
    {
      _id: newId(),
      userId: id('buyer'),
      type: 'payment.succeeded',
      title: 'Payment successful',
      message: 'Your payment of ৳3,200 for "Casio Vintage Digital Watch — Silver" was confirmed.',
      link: `/dashboard/user/orders/${keyToOrderId.get('order3')}`,
      isRead: true,
      createdAt: daysAgo(59, 12),
    },
    {
      _id: newId(),
      userId: id('buyer'),
      type: 'order.shipped',
      title: 'Your order is on the way',
      message: 'The seller marked "Bose QuietComfort Earbuds II" as ready for handover. Your order is confirmed and awaiting dispatch.',
      link: `/dashboard/user/orders/${keyToOrderId.get('order4')}`,
      isRead: false,
      createdAt: daysAgo(28, 10),
    },
    {
      _id: newId(),
      userId: id('pending'),
      type: 'seller.submitted',
      title: 'Seller application received',
      message: 'Your application for "Mahin\'s Gadget Garage" is awaiting admin review. We will notify you once it is reviewed.',
      link: '/dashboard/seller',
      isRead: false,
      createdAt: daysAgo(1, 15),
    },
    {
      _id: newId(),
      userId: adminId,
      type: 'listing.pending',
      title: '2 listings awaiting review',
      message: 'New listings from Adarsha Home & Hobby need moderation before they go live.',
      link: '/dashboard/admin/listings',
      isRead: false,
      createdAt: daysAgo(0, 9),
    },
    {
      _id: newId(),
      userId: adminId,
      type: 'seller.application.pending',
      title: 'New seller application',
      message: "Mahin Chowdhury submitted a seller application for Mahin's Gadget Garage.",
      link: '/dashboard/admin/sellers',
      isRead: false,
      createdAt: daysAgo(1, 15),
    },
  ];
  await colls.notifications.insertMany(notifications);

  /* ----------------------------- Contact messages --------------------------- */
  await colls.messages.insertOne({
    _id: newId(),
    name: 'Rifat Hossain',
    email: 'rifat@example.com',
    subject: 'Question about selling my old laptop',
    message: 'Hi Bechedaw team, can I sell a laptop that still has a pending EMI? Thanks!',
    createdAt: daysAgo(2, 17),
  });

  // Save final updatedAt for sold listings and add demo wishlist for the buyer.
  for (const key of ['soldSpeaker', 'soldReadingChair', 'soldWatch', 'soldEarbuds', 'soldLamp', 'soldVase']) {
    const listing = listingByKey.get(getListingId(key))!;
    await colls.listings.updateOne({ _id: listing._id }, { $set: { updatedAt: listing.updatedAt } });
  }
  await collection<any>(COLLECTIONS.users).updateOne(
    { _id: idsToObjectId(id('buyer')) },
    { $set: { wishlist: [getListingId('iphone11'), getListingId('guitar')], updatedAt: new Date() } },
  );
  await collection<any>(COLLECTIONS.users).updateOne(
    { _id: idsToObjectId(id('buyer2')) },
    { $set: { wishlist: [getListingId('sofa')], updatedAt: new Date() } },
  );

  await colls.payments.updateMany({ status: 'paid' }, { $set: { updatedAt: now } });

  console.log('\n[seed] Done! Summary:');
  console.log(`  Categories: ${categories.length}`);
  console.log(`  Listings: ${listingDocs.length} (${activeListings.length} active, ${pendingListings.length} pending, ${soldListings.length} sold)`);
  console.log(`  Orders: ${orders.length}, Reviews: ${reviews.length}`);
  console.log('\n  Demo credentials:');
  console.log(`  Admin:          ${demoUsers[0].email} / ${demoUsers[0].password}`);
  console.log(`  Seller (approved): ${demoUsers[1].email} / ${demoUsers[1].password}`);
  console.log(`  Seller 2 (approved): ${demoUsers[2].email} / ${demoUsers[2].password}`);
  console.log(`  Buyer:          ${demoUsers[3].email} / ${demoUsers[3].password}`);
  console.log(`  Buyer 2:        ${demoUsers[4].email} / ${demoUsers[4].password}`);
  console.log(`  Buyer 3 (rejected applicant): ${demoUsers[5].email} / ${demoUsers[5].password}`);
  console.log(`  Pending seller: ${demoUsers[6].email} / ${demoUsers[6].password}`);
}

function idsToObjectId(hex: string): ObjectId {
  return new ObjectId(hex);
}

seed()
  .then(async () => {
    await closeDb();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error('[seed] Failed:', error);
    await closeDb().catch(() => undefined);
    process.exit(1);
  });
