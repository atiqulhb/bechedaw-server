export type Role = 'admin' | 'user' | 'seller';
export type SellerStatus = 'pending' | 'approved' | 'rejected';

export interface UserDoc {
  _id: unknown;
  id?: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  image?: string | null;
  role: Role;
  sellerStatus?: SellerStatus | null;
  phone?: string;
  address?: string;
  businessName?: string;
  businessDescription?: string;
  isBanned?: boolean;
  wishlist?: string[];
  createdAt?: Date;
  updatedAt?: Date;
}

export interface CategoryDoc {
  _id: string;
  name: string;
  slug: string;
  description: string;
  image: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type ListingStatus = 'pending' | 'active' | 'sold' | 'rejected';
export type ListingCondition = 'new' | 'like-new' | 'used' | 'refurbished';

export interface ListingDoc {
  _id: string;
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId: string;
  condition: ListingCondition;
  location: string;
  sellerId: string;
  status: ListingStatus;
  rejectionReason?: string;
  isFeatured: boolean;
  views: number;
  isDeleted: boolean;
  reservedByOrderId?: string | null;
  reservedUntil?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ShippingAddress {
  fullName: string;
  phone: string;
  address: string;
  city: string;
  note?: string;
}

export type OrderStatus =
  | 'pending'
  | 'confirmed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

export type PaymentStatus = 'unpaid' | 'paid' | 'failed' | 'refunded';

export interface OrderDoc {
  _id: string;
  buyerId: string;
  sellerId: string;
  listingId: string;
  amount: number;
  currency: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  shippingAddress: ShippingAddress;
  listingSnapshot: {
    title: string;
    image: string;
    condition: ListingCondition;
    location: string;
  };
  buyerSnapshot: { name: string; email: string; phone?: string };
  sellerSnapshot: { name: string; businessName?: string };
  reservedUntil?: Date | null;
  checkoutSessionId?: string | null;
  checkoutLockUntil?: Date | null;
  paymentFinalizeLockUntil?: Date | null;
  paidAt?: Date | null;
  shippedAt?: Date | null;
  deliveredAt?: Date | null;
  cancelledAt?: Date | null;
  refundedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type TransactionStatus = 'pending' | 'paid' | 'failed' | 'refunded';

export interface PaymentDoc {
  _id: string;
  orderId: string;
  transactionId: string;
  providerSessionId?: string;
  providerPaymentIntentId?: string;
  amount: number;
  currency: string;
  method: string;
  status: TransactionStatus;
  gatewayResponse?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReviewDoc {
  _id: string;
  orderId: string;
  reviewerId: string;
  sellerId: string;
  listingId: string;
  rating: number;
  comment: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SellerApplicationDoc {
  _id: string;
  userId: string;
  businessName: string;
  businessDescription: string;
  nidOrDocument: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
  reviewedBy?: string | null;
  reviewedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NotificationDoc {
  _id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  isRead: boolean;
  createdAt: Date;
}

export interface ContactMessageDoc {
  _id: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  createdAt: Date;
}
