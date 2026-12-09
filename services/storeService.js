const path = require('path');
const fs = require('fs');
const nodemailer = require('nodemailer');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { createClient } = require('@supabase/supabase-js');

const dataFilePath = path.join(__dirname, '..', 'data', 'store.json');

const SUPABASE_URL =
    process.env.SUPABASE_URL || 'https://biejphllnbanlwtaavfb.supabase.co';
const SUPABASE_ANON_KEY =
    process.env.SUPABASE_ANON_KEY || 'sb_publishable_UScqYNk9n5vtw_uSHKrYsw_PUG-8Y4Y';

const supabase =
    SUPABASE_URL && SUPABASE_ANON_KEY
        ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
        : null;

const brevoTransporter =
    process.env.BREVO_SMTP_KEY
        ? nodemailer.createTransport({
              host: 'smtp-relay.brevo.com',
              port: 587,
              secure: false,
              auth: {
                  user: (process.env.BREVO_SMTP_USER || 'onesahulat@gmail.com').trim(),
                  pass: process.env.BREVO_SMTP_KEY.trim()
              }
          })
        : null;

const R2_ACCOUNT_ID =
    process.env.R2_ACCOUNT_ID || 'edbcc50cbab3387f5d670f83922759d5';
const R2_ACCESS_KEY_ID =
    process.env.R2_ACCESS_KEY_ID || 'b592dc098a57fac9a75775d754f1249b';
const R2_SECRET_ACCESS_KEY =
    process.env.R2_SECRET_ACCESS_KEY ||
    'a714c1e35391f3df867d9f44a660e76b9dc79e8dd72772ebfe200c49986ff232';
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || 'sahulatonewebsite';
const R2_PUBLIC_URL = (
    process.env.R2_PUBLIC_URL || 'https://pub-cb1d2b6d86ef4c959752d5e30cc98795.r2.dev'
).replace(/\/+$/, '');

const r2Client = new S3Client({
    region: 'auto',
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY
    }
});

const fallbackResetCodes = new Map();

function extractR2KeyFromUrl(urlString) {
    if (!urlString) return '';
    try {
        const cleanUrl = String(urlString).trim();
        if (!cleanUrl) return '';
        const parsed = new URL(cleanUrl);
        return parsed.pathname.replace(/^\/+/, '') || '';
    } catch (_) {
        const withoutQuery = String(urlString).split('?')[0];
        if (withoutQuery.startsWith(R2_PUBLIC_URL)) {
            return withoutQuery.slice(R2_PUBLIC_URL.length).replace(/^\/+/, '');
        }
        return '';
    }
}

async function uploadToCloudflareR2(file, folder = 'uploads', existingUrl = '') {
    if (!file) return existingUrl || '';

    const existingKey = extractR2KeyFromUrl(existingUrl);
    const safeName = (file.originalname || 'image.jpg')
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '-');

    const key = existingKey || `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${safeName}`;

    await r2Client.send(
        new PutObjectCommand({
            Bucket: R2_BUCKET_NAME,
            Key: key,
            Body: file.buffer,
            ContentType: file.mimetype || 'application/octet-stream'
        })
    );

    const baseUrl = `${R2_PUBLIC_URL}/${key}`;
    return existingKey ? `${baseUrl}?v=${Date.now()}` : baseUrl;
}

function parseGalleryList(raw) {
    if (Array.isArray(raw)) {
        return raw.map(String).map((u) => u.trim()).filter(Boolean);
    }
    if (typeof raw === 'string' && raw.trim()) {
        return raw
            .split(/\r?\n|,/)
            .map((u) => u.trim())
            .filter(Boolean);
    }
    return [];
}

function readLocalStore() {
    try {
        if (fs.existsSync(dataFilePath)) {
            const rawData = fs.readFileSync(dataFilePath, 'utf-8');
            return JSON.parse(rawData);
        }
    } catch (err) {
        console.warn('Local store read fallback:', err.message);
    }
    return {
        collections: [],
        products: [],
        heroBanners: [],
        announcementBars: [],
        contactMessages: []
    };
}

function writeLocalStore(data) {
    if (process.env.VERCEL) return;
    fs.writeFileSync(dataFilePath, JSON.stringify(data, null, 2));
}

function upsertLocalProductMeta(productId, meta) {
    if (process.env.VERCEL) return;
    try {
        const local = readLocalStore();
        local.products = local.products || [];
        const idx = local.products.findIndex((p) => String(p.id) === String(productId));
        const nextGallery = Array.isArray(meta.gallery)
            ? meta.gallery
            : (idx !== -1 ? local.products[idx].gallery || [] : []);

        if (idx !== -1) {
            local.products[idx] = {
                ...local.products[idx],
                image: meta.image ?? local.products[idx].image ?? '',
                gallery: nextGallery,
                rating: meta.rating ?? local.products[idx].rating ?? '4.9',
                reviewsCount: meta.reviewsCount ?? local.products[idx].reviewsCount ?? '',
                aboutItems: meta.aboutItems ?? local.products[idx].aboutItems ?? '',
                description: meta.description ?? local.products[idx].description ?? '',
                specifications: meta.specifications ?? local.products[idx].specifications ?? ''
            };
        } else {
            local.products.push({
                id: productId,
                name: meta.name || '',
                image: meta.image || nextGallery[0] || '',
                gallery: nextGallery,
                rating: meta.rating || '4.9',
                reviewsCount: meta.reviewsCount || '',
                aboutItems: meta.aboutItems || '',
                description: meta.description || '',
                specifications: meta.specifications || ''
            });
        }
        writeLocalStore(local);
    } catch (err) {
        console.warn('Local product meta save warning:', err.message);
    }
}

function isMissingColumnError(message = '') {
    return /could not find the ['"].+['"] column of ['"].+['"] in the schema cache/i.test(
        String(message)
    );
}

function mapCollectionRow(row) {
    return {
        id: row.id,
        name: row.name,
        icon: row.icon || 'fa-box',
        color: row.color || 'card-blue',
        image: row.image || '',
        bgImage: row.bg_image ?? row.bgImage ?? ''
    };
}

function mapProductRow(row, localMetaMap = null) {
    const meta = localMetaMap ? localMetaMap.get(String(row.id)) : null;
    const hasExplicitGallery =
        Object.prototype.hasOwnProperty.call(row, 'gallery') && row.gallery !== undefined && row.gallery !== null;
    const hasExplicitImage =
        Object.prototype.hasOwnProperty.call(row, 'image') && row.image !== undefined && row.image !== null;

    const gallery = hasExplicitGallery
        ? parseGalleryList(row.gallery)
        : (meta?.gallery ? parseGalleryList(meta.gallery) : []);

    const mainImage = hasExplicitImage
        ? String(row.image || '').trim()
        : (meta?.image || gallery[0] || '');

    const mergedGallery =
        hasExplicitGallery && gallery.length === 0 && !mainImage
            ? []
            : Array.from(new Set([mainImage, ...gallery].filter(Boolean)));

    const resolvedMain = mainImage || mergedGallery[0] || '';
    const resolvedRating =
        row.rating !== undefined && row.rating !== null && String(row.rating).trim() !== ''
            ? String(row.rating).trim()
            : (meta?.rating || '4.9');
    const resolvedReviewsCount =
        (row.reviews_count ?? row.reviewsCount ?? row.reviews ?? meta?.reviewsCount ?? '').toString().trim();
    const resolvedAboutItems =
        (row.about_items ?? row.aboutItems ?? meta?.aboutItems ?? '').toString();

    return {
        id: row.id,
        collectionId: row.collection_id ?? row.collectionId,
        isBestSeller: row.is_best_seller ?? row.isBestSeller ?? true,
        isDeal: row.is_deal ?? row.isDeal ?? false,
        name: row.name,
        price: row.price,
        oldPrice: row.old_price ?? row.oldPrice ?? '',
        badge: row.badge || '',
        badgeColor: row.badge_color ?? row.badgeColor ?? 'badge-orange',
        rating: resolvedRating,
        reviewsCount: resolvedReviewsCount,
        image: resolvedMain,
        gallery: mergedGallery,
        aboutItems: resolvedAboutItems,
        description: row.description || meta?.description || '',
        specifications: row.specifications || meta?.specifications || ''
    };
}

function mapHeroBannerRow(row) {
    return {
        id: row.id,
        badge: row.badge || '',
        title: row.title || 'Shop Smart • Live Better',
        description: row.description || '',
        buttonText: row.button_text ?? row.buttonText ?? 'Shop Now',
        buttonLink: row.button_link ?? row.buttonLink ?? '/collections',
        saleSmall: row.sale_small ?? row.saleSmall ?? 'UP TO',
        salePercent: row.sale_percent ?? row.salePercent ?? '50%',
        saleLabel: row.sale_label ?? row.saleLabel ?? 'MEGA SALE',
        image: row.image || ''
    };
}

function normalizeTickerSpeed(rawSpeed) {
    const allowed = ['slow', 'normal', 'fast', 'very-fast'];
    const val = String(rawSpeed || 'normal').trim().toLowerCase();
    return allowed.includes(val) ? val : 'normal';
}

function mapAnnouncementRow(row) {
    return {
        id: row.id,
        text: String(row.text || '').trim(),
        icon: String(row.icon || 'fa-bullhorn').trim(),
        direction: ['left', 'right', 'none'].includes(String(row.direction))
            ? String(row.direction)
            : 'left',
        speed: normalizeTickerSpeed(row.speed),
        isActive: row.is_active ?? row.isActive ?? true,
        isImportant: Boolean(row.is_important ?? row.isImportant ?? false)
    };
}

function parseProductSpecifications(rawSpecs, product, collection) {
    const specs = [];

    if (Array.isArray(rawSpecs)) {
        rawSpecs.forEach((item) => {
            if (item && typeof item === 'object' && item.label && item.value) {
                specs.push({ label: String(item.label), value: String(item.value) });
            } else if (typeof item === 'string' && item.includes(':')) {
                const idx = item.indexOf(':');
                specs.push({
                    label: item.slice(0, idx).trim(),
                    value: item.slice(idx + 1).trim()
                });
            }
        });
    } else if (typeof rawSpecs === 'string' && rawSpecs.trim()) {
        rawSpecs
            .split(/\r?\n|;/)
            .map((line) => line.trim())
            .filter(Boolean)
            .forEach((line) => {
                const sepIdx = line.indexOf(':');
                if (sepIdx > 0) {
                    specs.push({
                        label: line.slice(0, sepIdx).trim(),
                        value: line.slice(sepIdx + 1).trim()
                    });
                } else {
                    specs.push({ label: 'Feature', value: line });
                }
            });
    }

    if (specs.length === 0) {
        if (collection?.name) {
            specs.push({ label: 'Category', value: collection.name });
        }
        specs.push({ label: 'Price', value: `Rs. ${product.price}` });
        specs.push({ label: 'Availability', value: 'In Stock • Cash on Delivery' });
        specs.push({ label: 'Rating', value: product.rating || '4.9' });
    }

    return specs;
}

function normalizeCustomerEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function requireSupabase(res) {
    if (!supabase) {
        res.status(500).json({ error: 'Supabase is not configured on server.' });
        return false;
    }
    return true;
}

async function sendResetCodeEmail(toEmail, code) {
    if (!brevoTransporter) {
        throw new Error('BREVO_SMTP_KEY is missing in .env');
    }

    const senderEmail = (process.env.BREVO_SENDER_EMAIL || 'onesahulat@gmail.com').trim();
    const senderName = (process.env.BREVO_SENDER_NAME || 'sahulatone.shop').trim();

    await brevoTransporter.sendMail({
        from: `"${senderName}" <${senderEmail}>`,
        to: toEmail,
        subject: 'Sahulat One - Password Reset Verification Code',
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
                <h2 style="color: #001f3f; margin-top: 0;">Password Reset Code</h2>
                <p style="color: #334155; font-size: 14px;">
                    Use the 6-digit verification code below to reset your password:
                </p>
                <div style="font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #001f3f; background: #f8fafc; padding: 14px; text-align: center; border-radius: 8px; border: 1px dashed #94a3b8;">
                    ${code}
                </div>
                <p style="color: #64748b; font-size: 12px; margin-top: 16px;">
                    This code is valid for 10 minutes. If you did not request this, ignore this email.
                </p>
            </div>
        `
    });
}

async function getHeroBanners() {
    const local = readLocalStore();
    const localBanners = (local.heroBanners || []).map(mapHeroBannerRow);

    if (!supabase) {
        return localBanners;
    }

    const { data, error } = await supabase
        .from('hero_banners')
        .select('*')
        .order('id', { ascending: true });

    if (error) {
        return localBanners;
    }

    const dbBanners = (data || []).map(mapHeroBannerRow);
    return dbBanners.length > 0 ? dbBanners : localBanners;
}

async function getAnnouncementBars() {
    const local = readLocalStore();
    const defaultBars = [
        {
            id: 1,
            text: 'Free Delivery All Over Pakistan',
            icon: 'fa-truck',
            direction: 'left',
            speed: 'normal',
            isActive: true,
            isImportant: false
        },
        {
            id: 2,
            text: 'Secure Payments',
            icon: 'fa-shield-alt',
            direction: 'left',
            speed: 'normal',
            isActive: true,
            isImportant: false
        },
        {
            id: 3,
            text: '24/7 Customer Support',
            icon: 'fa-headset',
            direction: 'left',
            speed: 'normal',
            isActive: true,
            isImportant: false
        }
    ];

    const fallbackBars =
        Array.isArray(local.announcementBars) && local.announcementBars.length > 0
            ? local.announcementBars.map(mapAnnouncementRow)
            : defaultBars;

    if (!supabase) {
        return fallbackBars;
    }

    const { data, error } = await supabase
        .from('announcement_bars')
        .select('*')
        .order('id', { ascending: true });

    if (error) {
        return fallbackBars;
    }

    if (!Array.isArray(data) || data.length === 0) {
        const seedRows = fallbackBars.map((b) => ({
            id: b.id,
            text: b.text,
            icon: b.icon,
            direction: b.direction,
            speed: b.speed,
            is_active: b.isActive !== false,
            is_important: Boolean(b.isImportant)
        }));

        const { data: inserted, error: insErr } = await supabase
            .from('announcement_bars')
            .upsert(seedRows, { onConflict: 'id' })
            .select('*')
            .order('id', { ascending: true });

        if (!insErr && Array.isArray(inserted) && inserted.length > 0) {
            return inserted.map(mapAnnouncementRow);
        }
        return fallbackBars;
    }

    return data.map(mapAnnouncementRow);
}

async function getStoreData() {
    const [heroBanners, announcementBars] = await Promise.all([
        getHeroBanners(),
        getAnnouncementBars()
    ]);

    const local = readLocalStore();
    const localMetaMap = new Map(
        (local.products || []).map((p) => [
            String(p.id),
            {
                image: p.image || '',
                gallery: p.gallery || [],
                rating: p.rating || '4.9',
                reviewsCount: p.reviewsCount || '',
                aboutItems: p.aboutItems || '',
                description: p.description || '',
                specifications: p.specifications || ''
            }
        ])
    );

    if (!supabase) {
        return {
            collections: (local.collections || []).map(mapCollectionRow),
            products: (local.products || []).map((p) => mapProductRow(p, localMetaMap)),
            heroBanners,
            announcementBars
        };
    }

    const [{ data: colRows, error: colErr }, { data: prodRows, error: prodErr }] =
        await Promise.all([
            supabase.from('collections').select('*').order('id', { ascending: true }),
            supabase.from('products').select('*').order('id', { ascending: true })
        ]);

    if (colErr || prodErr) {
        console.error('Supabase read fallback to store.json:', colErr?.message || prodErr?.message);
        return {
            collections: (local.collections || []).map(mapCollectionRow),
            products: (local.products || []).map((p) => mapProductRow(p, localMetaMap)),
            heroBanners,
            announcementBars
        };
    }

    return {
        collections: (colRows || []).map(mapCollectionRow),
        products: (prodRows || []).map((p) => mapProductRow(p, localMetaMap)),
        heroBanners,
        announcementBars
    };
}

async function getAdminContactMessages() {
    try {
        if (supabase) {
            const { data, error } = await supabase
                .from('contact_messages')
                .select('*')
                .order('created_at', { ascending: false });
            if (!error && Array.isArray(data)) {
                return data;
            }
        }
    } catch (err) {
        console.warn('Contact messages Supabase read fallback:', err.message);
    }

    const local = readLocalStore();
    return Array.isArray(local.contactMessages) ? local.contactMessages : [];
}

async function fetchAdminOrdersList() {
    if (!supabase) return [];

    let { data: orderRows, error: ordErr } = await supabase
        .from('orders')
        .select('*')
        .order('created_at', { ascending: false });

    if (ordErr) {
        const fallbackRes = await supabase.from('orders').select('*');
        orderRows = fallbackRes.data || [];
    }

    const { data: custRows } = await supabase
        .from('customers')
        .select('email, full_name, phone, city, address');

    const custMap = new Map();
    (custRows || []).forEach((c) => {
        custMap.set(normalizeCustomerEmail(c.email), c);
    });

    return (orderRows || []).map((o) => {
        const cInfo = custMap.get(normalizeCustomerEmail(o.customer_email)) || {};
        return {
            id: o.id,
            orderNumber: o.order_number,
            customerName: o.customer_name || cInfo.full_name || o.customer_email,
            customerEmail: o.customer_email,
            customerPhone: o.customer_phone || cInfo.phone || '',
            customerCity: o.customer_city || cInfo.city || '',
            customerAddress: o.customer_address || cInfo.address || '',
            items: o.items || [],
            total: Number(o.total || 0),
            status: o.status || 'Processing',
            date: o.created_at ? new Date(o.created_at).toLocaleString() : ''
        };
    });
}

module.exports = {
    supabase,
    fallbackResetCodes,
    uploadToCloudflareR2,
    parseGalleryList,
    readLocalStore,
    writeLocalStore,
    upsertLocalProductMeta,
    isMissingColumnError,
    mapCollectionRow,
    mapProductRow,
    mapHeroBannerRow,
    normalizeTickerSpeed,
    mapAnnouncementRow,
    parseProductSpecifications,
    normalizeCustomerEmail,
    requireSupabase,
    sendResetCodeEmail,
    getHeroBanners,
    getAnnouncementBars,
    getStoreData,
    getAdminContactMessages,
    fetchAdminOrdersList
};