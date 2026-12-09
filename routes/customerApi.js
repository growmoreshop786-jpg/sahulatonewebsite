const express = require('express');
const router = express.Router();
const {
    supabase,
    fallbackResetCodes,
    normalizeCustomerEmail,
    requireSupabase,
    sendResetCodeEmail,
    readLocalStore,
    writeLocalStore
} = require('../services/storeService');

router.post('/newsletter', async (req, res) => {
    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!rawEmail || !emailRegex.test(rawEmail)) {
        return res.status(400).json({
            ok: false,
            success: false,
            message: 'Please enter a valid email address.'
        });
    }

    const createdAt = new Date().toISOString();

    try {
        if (supabase) {
            const { error } = await supabase
                .from('newsletter_subscribers')
                .upsert([{ email: rawEmail, created_at: createdAt }], {
                    onConflict: 'email',
                    ignoreDuplicates: false
                });

            if (error) {
                console.warn('Supabase newsletter upsert fallback used:', error.message);
            }
        }

        const local = readLocalStore();
        local.newsletterSubscribers = Array.isArray(local.newsletterSubscribers)
            ? local.newsletterSubscribers
            : [];

        const exists = local.newsletterSubscribers.some(
            (s) => String(s.email || '').toLowerCase() === rawEmail
        );
        if (!exists) {
            local.newsletterSubscribers.unshift({
                id: Date.now(),
                email: rawEmail,
                createdAt
            });
            writeLocalStore(local);
        }

        return res.json({
            ok: true,
            success: true,
            message: 'Subscribed! Your email has been saved.'
        });
    } catch (err) {
        console.error('Newsletter subscribe error:', err.message);
        return res.status(500).json({
            ok: false,
            success: false,
            message: 'Could not save subscription. Please try again.'
        });
    }
});

router.post('/auth/register', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    const password = String(req.body.password || '');
    const fullName = String(req.body.fullName || '').trim();
    const phone = String(req.body.phone || '').trim();
    const city = String(req.body.city || '').trim();
    const address = String(req.body.address || '').trim();

    if (!email || !password || password.length < 6) {
        return res.status(400).json({ error: 'Valid email and password (min 6 chars) required.' });
    }

    const { data: existing, error: findErr } = await supabase
        .from('customers')
        .select('email')
        .eq('email', email)
        .maybeSingle();

    if (findErr) return res.status(500).json({ error: findErr.message });
    if (existing) return res.status(409).json({ error: 'Account with this email already exists.' });

    const { data, error } = await supabase
        .from('customers')
        .insert([{
            email,
            password,
            full_name: fullName || email,
            phone,
            city,
            address
        }])
        .select('email, full_name, phone, city, address')
        .single();

    if (error) return res.status(500).json({ error: error.message });

    res.json({
        user: {
            email: data.email,
            fullName: data.full_name,
            phone: data.phone || '',
            city: data.city || '',
            address: data.address || ''
        }
    });
});

router.post('/auth/login', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    const password = String(req.body.password || '');

    const { data, error } = await supabase
        .from('customers')
        .select('email, password, full_name, phone, city, address')
        .eq('email', email)
        .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data || data.password !== password) {
        return res.status(401).json({ error: 'Invalid email or password.' });
    }

    res.json({
        user: {
            email: data.email,
            fullName: data.full_name,
            phone: data.phone || '',
            city: data.city || '',
            address: data.address || ''
        }
    });
});

router.post('/auth/forgot-password', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    if (!email) {
        return res.status(400).json({ error: 'Please enter your email address.' });
    }

    const { data: customer, error: findErr } = await supabase
        .from('customers')
        .select('email')
        .eq('email', email)
        .maybeSingle();

    if (findErr) return res.status(500).json({ error: findErr.message });
    if (!customer) {
        return res.status(404).json({ error: 'No account found with this email address.' });
    }

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = Date.now() + 10 * 60 * 1000;

    fallbackResetCodes.set(email, { code, expiresAt });

    const { error: updErr } = await supabase
        .from('customers')
        .update({
            reset_code: code,
            reset_code_expires_at: expiresAt
        })
        .eq('email', email);

    if (updErr) {
        console.warn('Supabase reset column update fallback used:', updErr.message);
    }

    try {
        await sendResetCodeEmail(email, code);
    } catch (mailErr) {
        console.error('Brevo SMTP error:', mailErr.message);
        return res.status(500).json({ error: 'Could not send verification email: ' + mailErr.message });
    }

    res.json({
        ok: true,
        message: 'A 6-digit verification code has been sent to your email.'
    });
});

router.post('/auth/reset-password', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    const code = String(req.body.code || '').trim();
    const newPassword = String(req.body.newPassword || '');

    if (!email || !code || !newPassword || newPassword.length < 6) {
        return res.status(400).json({
            error: 'Email, 6-digit code, and new password (min 6 chars) are required.'
        });
    }

    let validCode = '';
    let validExpiry = 0;

    const { data: customer, error: findErr } = await supabase
        .from('customers')
        .select('*')
        .eq('email', email)
        .maybeSingle();

    if (findErr) return res.status(500).json({ error: findErr.message });
    if (!customer) return res.status(404).json({ error: 'Account not found.' });

    if (customer.reset_code) {
        validCode = String(customer.reset_code).trim();
        validExpiry = Number(customer.reset_code_expires_at || 0);
    } else if (fallbackResetCodes.has(email)) {
        const mem = fallbackResetCodes.get(email);
        validCode = mem.code;
        validExpiry = mem.expiresAt;
    }

    if (!validCode || validCode !== code) {
        return res.status(400).json({ error: 'Invalid verification code.' });
    }

    if (validExpiry && Date.now() > validExpiry) {
        fallbackResetCodes.delete(email);
        return res.status(400).json({ error: 'Verification code has expired. Request a new code.' });
    }

    const { error: updErr } = await supabase
        .from('customers')
        .update({ password: newPassword })
        .eq('email', email);

    if (updErr) return res.status(500).json({ error: updErr.message });

    await supabase
        .from('customers')
        .update({ reset_code: '', reset_code_expires_at: 0 })
        .eq('email', email);

    fallbackResetCodes.delete(email);

    res.json({
        ok: true,
        message: 'Password updated successfully! You can now log in.'
    });
});

router.post('/customer/update-address', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    const fullName = String(req.body.fullName || '').trim();
    const phone = String(req.body.phone || '').trim();
    const city = String(req.body.city || '').trim();
    const address = String(req.body.address || '').trim();

    if (!email) {
        return res.status(400).json({ error: 'Customer email is required.' });
    }

    const { data, error } = await supabase
        .from('customers')
        .update({
            full_name: fullName || email,
            phone,
            city,
            address
        })
        .eq('email', email)
        .select('email, full_name, phone, city, address')
        .single();

    if (error) return res.status(500).json({ error: error.message });

    res.json({
        user: {
            email: data.email,
            fullName: data.full_name,
            phone: data.phone || '',
            city: data.city || '',
            address: data.address || ''
        }
    });
});

router.get('/customer/state', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.query.email);
    if (!email) {
        return res.status(400).json({ error: 'Customer email is required.' });
    }

    const [
        { data: cartRows, error: cartErr },
        { data: wishRows, error: wishErr },
        { data: orderRows, error: orderErr }
    ] = await Promise.all([
        supabase.from('customer_cart').select('*').eq('customer_email', email).order('id', { ascending: true }),
        supabase.from('customer_wishlist').select('*').eq('customer_email', email).order('id', { ascending: true }),
        supabase.from('orders').select('*').eq('customer_email', email).order('id', { ascending: false })
    ]);

    if (cartErr || wishErr || orderErr) {
        return res.status(500).json({
            error: (cartErr || wishErr || orderErr).message
        });
    }

    res.json({
        cart: (cartRows || []).map((r) => ({
            id: r.product_id,
            name: r.name,
            price: r.price,
            oldPrice: r.old_price || '',
            image: r.image || '',
            rating: r.rating || '4.8',
            qty: r.qty || 1
        })),
        wishlist: (wishRows || []).map((r) => ({
            id: r.product_id,
            name: r.name,
            price: r.price,
            oldPrice: r.old_price || '',
            image: r.image || '',
            rating: r.rating || '4.8'
        })),
        orders: (orderRows || []).map((o) => ({
            orderNumber: o.order_number,
            customerEmail: o.customer_email,
            customerName: o.customer_name,
            items: o.items || [],
            total: Number(o.total || 0),
            status: o.status || 'Processing',
            date: o.created_at ? new Date(o.created_at).toLocaleString() : ''
        }))
    });
});

router.post('/cart/add', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    const product = req.body.product;
    if (!email || !product || !product.id || !product.name) {
        return res.status(400).json({ error: 'Email and product are required.' });
    }

    const { data: existing, error: selErr } = await supabase
        .from('customer_cart')
        .select('id, qty')
        .eq('customer_email', email)
        .eq('product_id', String(product.id))
        .maybeSingle();

    if (selErr) return res.status(500).json({ error: selErr.message });

    if (existing) {
        const nextQty = Number(existing.qty || 1) + 1;
        const { error: updErr } = await supabase
            .from('customer_cart')
            .update({ qty: nextQty })
            .eq('id', existing.id);
        if (updErr) return res.status(500).json({ error: updErr.message });
    } else {
        const { error: insErr } = await supabase.from('customer_cart').insert([{
            customer_email: email,
            product_id: String(product.id),
            name: product.name,
            price: String(product.price || '0'),
            old_price: String(product.oldPrice || ''),
            image: product.image || '',
            rating: product.rating || '4.8',
            qty: 1
        }]);
        if (insErr) return res.status(500).json({ error: insErr.message });
    }

    res.json({ ok: true });
});

router.post('/cart/update', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    const productId = String(req.body.productId || '');
    const qty = Number(req.body.qty);

    if (!email || !productId) {
        return res.status(400).json({ error: 'Email and productId are required.' });
    }

    if (!Number.isFinite(qty) || qty <= 0) {
        const { error } = await supabase
            .from('customer_cart')
            .delete()
            .eq('customer_email', email)
            .eq('product_id', productId);
        if (error) return res.status(500).json({ error: error.message });
        return res.json({ ok: true });
    }

    const { error } = await supabase
        .from('customer_cart')
        .update({ qty })
        .eq('customer_email', email)
        .eq('product_id', productId);

    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true });
});

router.post('/wishlist/toggle', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    const product = req.body.product;
    if (!email || !product || !product.id || !product.name) {
        return res.status(400).json({ error: 'Email and product are required.' });
    }

    const { data: existing, error: selErr } = await supabase
        .from('customer_wishlist')
        .select('id')
        .eq('customer_email', email)
        .eq('product_id', String(product.id))
        .maybeSingle();

    if (selErr) return res.status(500).json({ error: selErr.message });

    if (existing) {
        const { error: delErr } = await supabase
            .from('customer_wishlist')
            .delete()
            .eq('id', existing.id);
        if (delErr) return res.status(500).json({ error: delErr.message });
        return res.json({ saved: false });
    }

    const { error: insErr } = await supabase.from('customer_wishlist').insert([{
        customer_email: email,
        product_id: String(product.id),
        name: product.name,
        price: String(product.price || '0'),
        old_price: String(product.oldPrice || ''),
        image: product.image || '',
        rating: product.rating || '4.8'
    }]);

    if (insErr) return res.status(500).json({ error: insErr.message });
    res.json({ saved: true });
});

router.post('/wishlist/clear', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    if (!email) return res.status(400).json({ error: 'Email is required.' });

    const { error } = await supabase
        .from('customer_wishlist')
        .delete()
        .eq('customer_email', email);

    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true });
});

router.post('/orders/create', async (req, res) => {
    if (!requireSupabase(res)) return;

    const email = normalizeCustomerEmail(req.body.email);
    const customerName = String(req.body.customerName || email).trim();
    const customerPhone = String(req.body.customerPhone || req.body.phone || '').trim();
    const customerCity = String(req.body.customerCity || req.body.city || '').trim();
    const customerAddress = String(req.body.customerAddress || req.body.address || '').trim();
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const total = Number(req.body.total || 0);

    if (!email || items.length === 0) {
        return res.status(400).json({ error: 'Valid customer and cart items are required.' });
    }

    const orderNumber = String(Math.floor(100000 + Math.random() * 900000));

    const insertPayload = {
        order_number: orderNumber,
        customer_email: email,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_city: customerCity,
        customer_address: customerAddress,
        items,
        total
    };

    let { error: ordErr } = await supabase.from('orders').insert([insertPayload]);

    if (ordErr) {
        const retry = await supabase.from('orders').insert([{
            order_number: orderNumber,
            customer_email: email,
            customer_name: customerName,
            items,
            total
        }]);
        ordErr = retry.error;
    }

    if (ordErr) return res.status(500).json({ error: ordErr.message });

    const { error: clrErr } = await supabase
        .from('customer_cart')
        .delete()
        .eq('customer_email', email);

    if (clrErr) return res.status(500).json({ error: clrErr.message });

    res.json({ ok: true, orderNumber });
});

module.exports = router;