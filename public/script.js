document.addEventListener('DOMContentLoaded', () => {
    const ACTIVE_SESSION_KEY = 'sahulat_one_active_customer_v1';

    let currentCart = [];
    let currentWishlist = [];
    let currentOrders = [];

    function normalizeEmail(email) {
        return String(email || '').trim().toLowerCase();
    }

    function readJson(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (err) {
            return fallback;
        }
    }

    function writeJson(key, value) {
        localStorage.setItem(key, JSON.stringify(value));
    }

    function getActiveCustomer() {
        const session = readJson(ACTIVE_SESSION_KEY, null);
        if (!session || !session.email) return null;
        return {
            email: normalizeEmail(session.email),
            fullName: session.fullName || normalizeEmail(session.email),
            phone: session.phone || '',
            city: session.city || '',
            address: session.address || ''
        };
    }

    window.getActiveCustomer = getActiveCustomer;

    function parsePrice(value) {
        const cleaned = String(value || '0').replace(/[^0-9.]/g, '');
        const num = parseFloat(cleaned);
        return Number.isNaN(num) ? 0 : num;
    }

    function formatPKR(num) {
        return Number(num || 0).toLocaleString('en-PK');
    }

    function showToast(message, type = 'success') {
        let toast = document.getElementById('sahulatToast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'sahulatToast';
            document.body.appendChild(toast);
        }

        const isError = type === 'error';
        toast.style.cssText = [
            'position:fixed',
            'bottom:22px',
            'right:22px',
            'background:' + (isError ? '#ffffff' : '#001f3f'),
            'color:' + (isError ? '#001f3f' : '#ffffff'),
            'border:1.5px solid #001f3f',
            'border-left:4px solid #FED000',
            'padding:12px 18px',
            'border-radius:8px',
            'font-size:13.5px',
            'font-weight:700',
            'box-shadow:0 8px 22px rgba(0,31,63,0.22)',
            'z-index:99999',
            'opacity:0',
            'transform:translateY(10px)',
            'transition:all 0.25s ease'
        ].join(';');

        toast.textContent = message;
        requestAnimationFrame(() => {
            toast.style.opacity = '1';
            toast.style.transform = 'translateY(0)';
        });

        clearTimeout(window.__sahulatToastTimer);
        window.__sahulatToastTimer = setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(10px)';
        }, 2400);
    }

    window.showToast = showToast;

    function requireLoginForAction() {
        const user = getActiveCustomer();
        if (user) return user;
        showToast('Please log in to save to your account.', 'error');
        if (typeof window.openLoginModal === 'function') {
            window.openLoginModal(null);
        }
        return null;
    }

    function getProductDataFromCard(card, fallbackIndex = 0) {
        const title = card.querySelector('h5')?.textContent?.trim() || `Product ${fallbackIndex + 1}`;
        const imgSrc = card.querySelector('img')?.getAttribute('src') || '';
        const ratingText = card.querySelector('.rating span')?.textContent?.trim() || '4.8';

        const priceBox = card.querySelector('.price');
        const oldPriceText = priceBox?.querySelector('.old-price')?.textContent?.replace(/Rs\.?/i, '').trim() || '';
        let currentPriceText = '';
        if (priceBox) {
            const clone = priceBox.cloneNode(true);
            const oldEl = clone.querySelector('.old-price');
            if (oldEl) oldEl.remove();
            currentPriceText = clone.textContent.replace(/Rs\.?/i, '').trim();
        }

        const id =
            card.getAttribute('data-product-id') ||
            `${fallbackIndex}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

        return {
            id,
            name: title,
            price: currentPriceText || '0',
            oldPrice: oldPriceText,
            image: imgSrc,
            rating: ratingText
        };
    }

    function updateHeaderAccountLabel() {
        const activeUser = getActiveCustomer();
        const nameEl = document.getElementById('headerAccountName');
        if (nameEl) {
            nameEl.textContent = activeUser ? activeUser.fullName : 'Login / Register';
            nameEl.title = activeUser ? 'Open Customer Dashboard' : 'Customer Login / Register';
            return;
        }

        const loginAction = document.getElementById('loginAction');
        const candidates = loginAction
            ? [loginAction]
            : Array.from(document.querySelectorAll('.header-actions .action-item')).filter((el) =>
                  (el.textContent || '').toLowerCase().includes('login')
              );

        candidates.forEach((item) => {
            const labelEl = item.querySelector('strong') || item.querySelector('span');
            if (labelEl) {
                labelEl.textContent = activeUser ? activeUser.fullName : 'Login / Register';
                labelEl.title = activeUser ? 'Open Customer Dashboard' : 'Customer Login / Register';
            }
        });
    }

    function renderOrderItemsWithImages(items) {
        return (items || [])
            .map((item) => {
                const qty = Number(item.qty || 1);
                const unitPrice = parsePrice(item.price);
                const lineTotal = unitPrice * qty;
                const imgHtml = item.image
                    ? `<img src="${item.image}" alt="${item.name}" style="width:48px; height:48px; object-fit:cover; border-radius:8px; border:1px solid #e2e8f0; flex-shrink:0;">`
                    : `<div style="width:48px; height:48px; border-radius:8px; background:#e2e8f0; display:flex; align-items:center; justify-content:center; color:#001f3f; flex-shrink:0;"><i class="fa-solid fa-box"></i></div>`;

                return `
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; padding:8px 0; border-bottom:1px dashed #e2e8f0;">
                        <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                            ${imgHtml}
                            <div>
                                <div style="font-weight:700; color:#0f172a; font-size:14px;">${item.name}</div>
                                <div style="font-size:12.5px; color:#64748b;">Rs. ${formatPKR(unitPrice)} × ${qty}</div>
                            </div>
                        </div>
                        <strong style="color:#001f3f; font-size:13.5px; white-space:nowrap;">Rs. ${formatPKR(lineTotal)}</strong>
                    </div>
                `;
            })
            .join('');
    }

    function renderAccountDashboardPage() {
        const shell = document.getElementById('accountDashboardShell');
        const guestNotice = document.getElementById('accountGuestNotice');
        if (!shell || !guestNotice) return;

        const user = getActiveCustomer();
        if (!user) {
            shell.style.display = 'none';
            guestNotice.style.display = 'block';
            return;
        }

        guestNotice.style.display = 'none';
        shell.style.display = 'grid';

        const initialEl = document.getElementById('dashAvatarInitial');
        const nameEl = document.getElementById('dashSidebarName');
        const emailEl = document.getElementById('dashSidebarEmail');
        const statOrders = document.getElementById('dashStatOrders');
        const statWishlist = document.getElementById('dashStatWishlist');
        const statCart = document.getElementById('dashStatCart');
        const overviewAddr = document.getElementById('dashOverviewAddress');
        const ordersContainer = document.getElementById('dashOrdersContainer');

        if (initialEl) initialEl.textContent = (user.fullName || user.email).charAt(0).toUpperCase();
        if (nameEl) nameEl.textContent = user.fullName;
        if (emailEl) emailEl.textContent = user.email;
        if (statOrders) statOrders.textContent = String(currentOrders.length);
        if (statWishlist) statWishlist.textContent = String(currentWishlist.length);
        if (statCart) {
            const totalQty = currentCart.reduce((s, i) => s + (i.qty || 1), 0);
            statCart.textContent = String(totalQty);
        }

        if (overviewAddr) {
            const addrParts = [user.fullName, user.phone, user.address, user.city].filter(Boolean);
            overviewAddr.textContent = addrParts.length > 0 ? addrParts.join(' • ') : 'No delivery address saved yet.';
        }

        const addrFullName = document.getElementById('addrFullName');
        const addrPhone = document.getElementById('addrPhone');
        const addrCity = document.getElementById('addrCity');
        const addrStreet = document.getElementById('addrStreet');

        if (addrFullName) addrFullName.value = user.fullName || '';
        if (addrPhone) addrPhone.value = user.phone || '';
        if (addrCity) addrCity.value = user.city || '';
        if (addrStreet) addrStreet.value = user.address || '';

        if (ordersContainer) {
            if (currentOrders.length === 0) {
                ordersContainer.innerHTML = '<div style="color:#64748b; padding:12px 0;">No orders placed under this account yet.</div>';
            } else {
                ordersContainer.innerHTML = currentOrders
                    .map((ord) => {
                        return `
                            <div class="order-card-item">
                                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                                    <strong style="color:#001f3f; font-size:15px;">Order #${ord.orderNumber}</strong>
                                    <span class="order-status-pill">${ord.status || 'Processing'}</span>
                                </div>
                                <div style="margin-bottom:8px;">${renderOrderItemsWithImages(ord.items)}</div>
                                <div style="display:flex; justify-content:space-between; font-size:13px; color:#64748b; font-weight:700;">
                                    <span>Total: Rs. ${formatPKR(ord.total)}</span>
                                    <span>${ord.date}</span>
                                </div>
                            </div>
                        `;
                    })
                    .join('');
            }
        }
    }

    function updateHeaderBadges() {
        const totalCartQty = currentCart.reduce((sum, item) => sum + (item.qty || 1), 0);
        const totalWishlistQty = currentWishlist.length;

        const cartBadge = document.getElementById('cartBadge');
        const cartCountText = document.getElementById('cartCountText');
        const wishlistBadge = document.getElementById('wishlistBadge');
        const wishlistCountText = document.getElementById('wishlistCountText');

        if (cartBadge) cartBadge.textContent = String(totalCartQty);
        if (cartCountText) cartCountText.textContent = `(${totalCartQty})`;

        if (wishlistBadge) wishlistBadge.textContent = String(totalWishlistQty);
        if (wishlistCountText) wishlistCountText.textContent = `(${totalWishlistQty})`;
    }

    function syncHeartButtons() {
        const savedIds = new Set(currentWishlist.map((item) => String(item.id)));

        document.querySelectorAll('.product-card').forEach((card, idx) => {
            const product = getProductDataFromCard(card, idx);
            const heartBtn = card.querySelector('.wishlist-toggle-btn');
            if (!heartBtn) return;

            const isSaved = savedIds.has(String(product.id));
            heartBtn.classList.toggle('is-wishlisted', isSaved);
            const icon = heartBtn.querySelector('i');
            if (icon) {
                icon.className = isSaved ? 'fa-solid fa-heart' : 'fa-regular fa-heart';
            }
        });

        document.querySelectorAll('.pd-bs-wish[data-product-id]').forEach((btn) => {
            const pid = String(btn.getAttribute('data-product-id') || '');
            const isSaved = savedIds.has(pid);
            btn.classList.toggle('is-active', isSaved);
            btn.innerHTML = isSaved ? '<i class="fa-solid fa-heart"></i>' : '<i class="fa-regular fa-heart"></i>';
        });

        const pdWishBtn = document.getElementById('pdWishlistBtn');
        const mainGrid = document.querySelector('.pd-main-grid[data-product-id]');
        if (pdWishBtn && mainGrid) {
            const pid = String(mainGrid.getAttribute('data-product-id') || '');
            const isSaved = savedIds.has(pid);
            pdWishBtn.classList.toggle('is-wishlisted', isSaved);
            pdWishBtn.innerHTML = isSaved ? '<i class="fa-solid fa-heart"></i>' : '<i class="fa-regular fa-heart"></i>';
        }
    }

    async function addProductToCart(product, options = {}) {
        const user = requireLoginForAction();
        if (!user) return { ok: false };
        if (!product || !product.name) {
            showToast('Unable to add product to cart.', 'error');
            return { ok: false };
        }

        const qty = Math.max(1, Number(options.qty || product.qty || 1));
        const payloadProduct = {
            ...product,
            name: options.color ? `${product.name} (${options.color})` : product.name
        };

        let lastData = {};
        let lastRes = null;

        for (let i = 0; i < qty; i += 1) {
            lastRes = await fetch('/api/cart/add', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: user.email, product: payloadProduct })
            });
            lastData = await lastRes.json();
            if (!lastRes.ok) {
                showToast(lastData.error || 'Failed to add to cart.', 'error');
                return { ok: false };
            }
        }

        await syncCustomerStateFromSupabase();
        const totalQty = currentCart.reduce((sum, item) => sum + (item.qty || 1), 0);
        if (!options.silentToast) {
            showToast(`${payloadProduct.name}${qty > 1 ? ` ×${qty}` : ''} added to cart (${totalQty})`, 'success');
        }
        return { ok: true, totalQty, data: lastData };
    }

    async function setCartItemQty(productId, qty) {
        const user = requireLoginForAction();
        if (!user) return;

        const res = await fetch('/api/cart/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: user.email, productId, qty })
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || 'Failed to update cart.', 'error');
            return;
        }

        await syncCustomerStateFromSupabase();
    }

    async function toggleProductWishlist(product, options = {}) {
        const user = requireLoginForAction();
        if (!user) return { ok: false };
        if (!product || !product.name) {
            showToast('Unable to update wishlist.', 'error');
            return { ok: false };
        }

        const res = await fetch('/api/wishlist/toggle', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: user.email, product })
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || 'Failed to update wishlist.', 'error');
            return { ok: false };
        }

        await syncCustomerStateFromSupabase();
        if (!options.silentToast) {
            showToast(
                data.saved ? `${product.name} added to wishlist.` : `${product.name} removed from wishlist.`,
                'success'
            );
        }
        return { ok: true, saved: Boolean(data.saved) };
    }

    window.sahulatAddToCart = addProductToCart;
    window.sahulatToggleWishlist = toggleProductWishlist;

    function renderWishlistPage() {
        const grid = document.getElementById('wishlistPageGrid');
        const emptyBox = document.getElementById('wishlistEmptyState');
        const toolbar = document.getElementById('wishlistToolbar');
        const totalEl = document.getElementById('wishlistPageTotal');

        if (!grid) return;

        if (totalEl) totalEl.textContent = String(currentWishlist.length);

        if (currentWishlist.length === 0) {
            grid.innerHTML = '';
            if (toolbar) toolbar.style.display = 'none';
            if (emptyBox) emptyBox.style.display = 'block';
            return;
        }

        if (toolbar) toolbar.style.display = 'flex';
        if (emptyBox) emptyBox.style.display = 'none';

        grid.innerHTML = currentWishlist
            .map(
                (item) => `
                <div class="wl-card">
                    <button type="button" class="wl-remove-btn" data-remove-wishlist="${item.id}" title="Remove item">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                    <img src="${item.image}" alt="${item.name}">
                    <div class="wl-card-body">
                        <h5>${item.name}</h5>
                        <div class="wl-card-rating">
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star-half-stroke"></i>
                            <span>${item.rating || '4.8'}</span>
                        </div>
                        <div class="wl-card-price">
                            Rs. ${item.price}
                            ${item.oldPrice ? `<span class="old-price">Rs. ${item.oldPrice}</span>` : ''}
                        </div>
                        <button type="button" class="wl-move-cart-btn" data-move-to-cart="${item.id}">
                            <i class="fa-solid fa-cart-shopping"></i> Move to Cart
                        </button>
                    </div>
                </div>
            `
            )
            .join('');

        grid.querySelectorAll('[data-remove-wishlist]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const targetId = btn.getAttribute('data-remove-wishlist');
                const found = currentWishlist.find((i) => String(i.id) === String(targetId));
                if (found) {
                    await toggleProductWishlist(found);
                }
            });
        });

        grid.querySelectorAll('[data-move-to-cart]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const targetId = btn.getAttribute('data-move-to-cart');
                const found = currentWishlist.find((i) => String(i.id) === String(targetId));
                if (found) {
                    await addProductToCart(found);
                }
            });
        });
    }

    function renderCartPage() {
        const listEl = document.getElementById('cartPageItems');
        const summaryEl = document.getElementById('cartSummaryCard');
        const emptyEl = document.getElementById('cartEmptyState');

        if (!listEl) return;

        if (currentCart.length === 0) {
            listEl.innerHTML = '';
            if (summaryEl) summaryEl.style.display = 'none';
            if (emptyEl) emptyEl.style.display = 'block';
            return;
        }

        if (summaryEl) summaryEl.style.display = 'block';
        if (emptyEl) emptyEl.style.display = 'none';

        let subtotal = 0;
        let count = 0;

        listEl.innerHTML = currentCart
            .map((item) => {
                const qty = item.qty || 1;
                const unitPrice = parsePrice(item.price);
                subtotal += unitPrice * qty;
                count += qty;

                return `
                    <div class="cart-item-row">
                        <div class="cart-item-info">
                            <img src="${item.image}" alt="${item.name}">
                            <div>
                                <h4>${item.name}</h4>
                                <div class="cart-item-unit-price">Rs. ${formatPKR(unitPrice)}</div>
                            </div>
                        </div>
                        <div class="cart-qty-controls">
                            <button type="button" class="cart-qty-btn" data-dec-qty="${item.id}">-</button>
                            <span class="cart-qty-val">${qty}</span>
                            <button type="button" class="cart-qty-btn" data-inc-qty="${item.id}">+</button>
                        </div>
                        <button type="button" class="cart-item-remove" data-del-cart="${item.id}" title="Remove item">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
                `;
            })
            .join('');

        const itemCountSpan = document.getElementById('summaryItemCount');
        const subtotalSpan = document.getElementById('summarySubtotal');
        const totalSpan = document.getElementById('summaryTotal');

        if (itemCountSpan) itemCountSpan.textContent = String(count);
        if (subtotalSpan) subtotalSpan.textContent = `Rs. ${formatPKR(subtotal)}`;
        if (totalSpan) totalSpan.textContent = `Rs. ${formatPKR(subtotal)}`;

        listEl.querySelectorAll('[data-dec-qty]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-dec-qty');
                const found = currentCart.find((i) => String(i.id) === String(id));
                if (!found) return;
                const nextQty = (found.qty || 1) - 1;
                await setCartItemQty(id, nextQty);
                if (nextQty <= 0) {
                    showToast('Item removed from cart.', 'success');
                }
            });
        });

        listEl.querySelectorAll('[data-inc-qty]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-inc-qty');
                const found = currentCart.find((i) => String(i.id) === String(id));
                if (!found) return;
                await setCartItemQty(id, (found.qty || 1) + 1);
            });
        });

        listEl.querySelectorAll('[data-del-cart]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-del-cart');
                await setCartItemQty(id, 0);
                showToast('Item removed from cart.', 'success');
            });
        });
    }

    function applyAllCustomerUI() {
        updateHeaderAccountLabel();
        updateHeaderBadges();
        syncHeartButtons();
        renderWishlistPage();
        renderCartPage();
        renderAccountDashboardPage();
    }

    async function syncCustomerStateFromSupabase() {
        const user = getActiveCustomer();
        if (!user) {
            currentCart = [];
            currentWishlist = [];
            currentOrders = [];
            applyAllCustomerUI();
            return;
        }

        try {
            const res = await fetch(`/api/customer/state?email=${encodeURIComponent(user.email)}`);
            if (res.ok) {
                const data = await res.json();
                currentCart = Array.isArray(data.cart) ? data.cart : [];
                currentWishlist = Array.isArray(data.wishlist) ? data.wishlist : [];
                currentOrders = Array.isArray(data.orders) ? data.orders : [];
            }
        } catch (_) {
            // Keep existing state on transient network error
        }

        applyAllCustomerUI();
    }

    syncCustomerStateFromSupabase();

    // REGISTER NEW CUSTOMER ACCOUNT IN SUPABASE -> SWITCH TO LOG IN VIEW
    const registerForm = document.getElementById('registerModalForm');
    if (registerForm) {
        registerForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fullName = (document.getElementById('regFullName')?.value || '').trim();
            const phone = (document.getElementById('regPhone')?.value || '').trim();
            const email = normalizeEmail(document.getElementById('regEmail')?.value);
            const password = document.getElementById('regPassword')?.value || '';
            const city = (document.getElementById('regCity')?.value || '').trim();
            const address = (document.getElementById('regAddress')?.value || '').trim();

            const res = await fetch('/api/auth/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fullName, phone, email, password, city, address })
            });
            const data = await res.json();

            if (!res.ok) {
                showToast(data.error || 'Registration failed.', 'error');
                return;
            }

            registerForm.reset();
            if (typeof window.switchAuthModalToLogin === 'function') {
                window.switchAuthModalToLogin(email);
            }
            showToast('Account registered! Please log in with your email and password.', 'success');
        });
    }

    // LOGIN EXISTING CUSTOMER ACCOUNT FROM SUPABASE -> OPEN /account DASHBOARD PAGE
    const loginForm = document.getElementById('loginModalForm');
    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const email = normalizeEmail(document.getElementById('loginEmailInput')?.value);
            const password = document.getElementById('loginPasswordInput')?.value || '';

            const res = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });
            const data = await res.json();

            if (!res.ok) {
                showToast(data.error || 'Invalid email or password.', 'error');
                return;
            }

            writeJson(ACTIVE_SESSION_KEY, data.user);
            loginForm.reset();
            if (typeof window.closeLoginModal === 'function') {
                window.closeLoginModal();
            }
            window.location.href = '/account';
        });
    }

    // DASHBOARD TABS (Dashboard, My Orders, Track Order, Saved Address)
    document.querySelectorAll('[data-dash-tab]').forEach((tabBtn) => {
        tabBtn.addEventListener('click', () => {
            const target = tabBtn.getAttribute('data-dash-tab');
            document.querySelectorAll('[data-dash-tab]').forEach((b) => b.classList.remove('is-active'));
            tabBtn.classList.add('is-active');

            document.querySelectorAll('.cust-panel').forEach((panel) => {
                panel.classList.toggle('is-active', panel.id === `dashPanel-${target}`);
            });
        });
    });

    // TRACK ORDER SEARCH ON DASHBOARD WITH PRODUCT IMAGES
    const trackSearchBtn = document.getElementById('trackOrderSearchBtn');
    const trackInput = document.getElementById('trackOrderNumberInput');
    const trackResult = document.getElementById('trackOrderResult');

    if (trackSearchBtn && trackInput && trackResult) {
        trackSearchBtn.addEventListener('click', () => {
            const query = trackInput.value.trim().replace(/^#/, '');
            if (!query) {
                showToast('Please enter an order number to track.', 'error');
                return;
            }
            const found = currentOrders.find((o) => String(o.orderNumber) === query);
            if (!found) {
                trackResult.innerHTML = `<div style="padding:14px; border:1px solid #cbd5e1; border-radius:10px; color:#001f3f; font-weight:700;">No order #${query} found under your account.</div>`;
                return;
            }
            trackResult.innerHTML = `
                <div class="order-card-item">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                        <strong style="font-size:16px; color:#001f3f;">Order #${found.orderNumber}</strong>
                        <span class="order-status-pill">${found.status || 'Processing'}</span>
                    </div>
                    <div style="margin-bottom:8px;">${renderOrderItemsWithImages(found.items)}</div>
                    <div style="color:#64748b; font-size:13px; font-weight:700;">Total: Rs. ${formatPKR(found.total)} • Placed on ${found.date}</div>
                </div>
            `;
        });
    }

    // SAVE ADDRESS ON DASHBOARD -> UPDATES SUPABASE
    const dashAddressForm = document.getElementById('dashAddressForm');
    if (dashAddressForm) {
        dashAddressForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const user = getActiveCustomer();
            if (!user) return;

            const fullName = (document.getElementById('addrFullName')?.value || '').trim();
            const phone = (document.getElementById('addrPhone')?.value || '').trim();
            const city = (document.getElementById('addrCity')?.value || '').trim();
            const address = (document.getElementById('addrStreet')?.value || '').trim();

            const res = await fetch('/api/customer/update-address', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: user.email, fullName, phone, city, address })
            });
            const data = await res.json();

            if (!res.ok) {
                showToast(data.error || 'Failed to save address.', 'error');
                return;
            }

            writeJson(ACTIVE_SESSION_KEY, data.user);
            applyAllCustomerUI();
            showToast('Delivery address saved to your account.', 'success');
        });
    }

    // DASHBOARD LOG OUT BUTTON
    const dashLogoutBtn = document.getElementById('dashLogoutBtn');
    if (dashLogoutBtn) {
        dashLogoutBtn.addEventListener('click', () => {
            localStorage.removeItem(ACTIVE_SESSION_KEY);
            window.location.href = '/';
        });
    }

    // Header Wishlist & Cart Clicks
    const wishlistAction = document.getElementById('wishlistAction');
    if (wishlistAction) {
        wishlistAction.style.cursor = 'pointer';
        wishlistAction.addEventListener('click', () => {
            window.location.href = '/wishlist';
        });
    }

    const cartAction = document.getElementById('cartAction');
    if (cartAction) {
        cartAction.style.cursor = 'pointer';
        cartAction.addEventListener('click', () => {
            window.location.href = '/cart';
        });
    }

    // Add to Cart & Wishlist Heart Clicks
    document.querySelectorAll('.add-to-cart-btn').forEach((btn, idx) => {
        btn.addEventListener('click', async (e) => {
            e.preventDefault();
            const card = btn.closest('.product-card');
            if (card) {
                await addProductToCart(getProductDataFromCard(card, idx));
            }
        });
    });

    document.querySelectorAll('.wishlist-toggle-btn').forEach((btn, idx) => {
        btn.addEventListener('click', async (e) => {
            e.preventDefault();
            const card = btn.closest('.product-card');
            if (card) {
                await toggleProductWishlist(getProductDataFromCard(card, idx));
            }
        });
    });

    // Clear Wishlist Button
    const clearWishlistBtn = document.getElementById('clearWishlistBtn');
    if (clearWishlistBtn) {
        clearWishlistBtn.addEventListener('click', async () => {
            const user = requireLoginForAction();
            if (!user) return;

            const res = await fetch('/api/wishlist/clear', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: user.email })
            });
            if (res.ok) {
                await syncCustomerStateFromSupabase();
                showToast('Wishlist cleared.', 'success');
            }
        });
    }

    // STEP 1: PROCEED TO CHECKOUT -> SHOW FULL CUSTOMER & PRODUCT REVIEW ON CART PAGE
    const checkoutBtn = document.getElementById('proceedCheckoutBtn');
    const reviewCard = document.getElementById('orderReviewCard');
    const reviewFormContent = document.getElementById('orderReviewFormContent');
    const confirmOrderBtn = document.getElementById('confirmFinalOrderBtn');
    const backToCartReviewBtn = document.getElementById('backToCartReviewBtn');
    const ringBox = document.getElementById('orderRingStatusBox');
    const ringEl = document.getElementById('orderStatusRing');
    const statusTitle = document.getElementById('orderStatusTitle');
    const statusSub = document.getElementById('orderStatusSub');

    function resetOrderRingState() {
        if (ringEl) {
            ringEl.classList.remove('is-success');
            ringEl.style.backgroundColor = '';
            ringEl.style.borderColor = '';
            ringEl.innerHTML = '';
        }
        if (statusTitle) statusTitle.textContent = 'Apka order send kiya ja raha hy';
        if (statusSub) statusSub.textContent = 'Please wait while we confirm your order...';
        if (ringBox) ringBox.classList.remove('is-visible');
        if (reviewFormContent) reviewFormContent.style.display = 'block';
        if (confirmOrderBtn) confirmOrderBtn.disabled = false;
    }

    if (checkoutBtn) {
        checkoutBtn.addEventListener('click', async () => {
            const activeUser = requireLoginForAction();
            if (!activeUser) return;

            if (currentCart.length === 0) {
                showToast('Your cart is empty. Please add items first.', 'error');
                return;
            }

            if (reviewCard) {
                const nameInput = document.getElementById('reviewCustomerName');
                const phoneInput = document.getElementById('reviewCustomerPhone');
                const cityInput = document.getElementById('reviewCustomerCity');
                const emailInput = document.getElementById('reviewCustomerEmail');
                const addrInput = document.getElementById('reviewCustomerAddress');
                const itemsListEl = document.getElementById('reviewItemsList');
                const grandTotalEl = document.getElementById('reviewGrandTotal');

                if (nameInput) nameInput.value = activeUser.fullName || '';
                if (phoneInput) phoneInput.value = activeUser.phone || '';
                if (cityInput) cityInput.value = activeUser.city || '';
                if (emailInput) emailInput.value = activeUser.email || '';
                if (addrInput) addrInput.value = activeUser.address || '';

                let total = 0;
                if (itemsListEl) {
                    itemsListEl.innerHTML = currentCart
                        .map((item) => {
                            const qty = Number(item.qty || 1);
                            const unit = parsePrice(item.price);
                            const lineTotal = unit * qty;
                            total += lineTotal;
                            const imgTag = item.image
                                ? `<img src="${item.image}" alt="${item.name}" style="width:44px; height:44px; object-fit:cover; border-radius:6px; border:1px solid #cbd5e1; flex-shrink:0;">`
                                : '';
                            return `
                                <div class="review-item-line">
                                    <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                                        ${imgTag}
                                        <span><strong>${item.name}</strong> × ${qty}</span>
                                    </div>
                                    <strong>Rs. ${formatPKR(lineTotal)}</strong>
                                </div>
                            `;
                        })
                        .join('');
                }
                if (grandTotalEl) grandTotalEl.textContent = `Rs. ${formatPKR(total)}`;

                resetOrderRingState();
                reviewCard.classList.add('is-open');
                reviewCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }

            const total = currentCart.reduce((sum, item) => sum + parsePrice(item.price) * (item.qty || 1), 0);
            const res = await fetch('/api/orders/create', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: activeUser.email,
                    customerName: activeUser.fullName,
                    customerPhone: activeUser.phone,
                    customerCity: activeUser.city,
                    customerAddress: activeUser.address,
                    items: currentCart,
                    total
                })
            });
            const data = await res.json();

            if (!res.ok) {
                showToast(data.error || 'Failed to place order.', 'error');
                return;
            }

            await syncCustomerStateFromSupabase();
            showToast(`Order #${data.orderNumber} placed for ${activeUser.email}!`, 'success');
            setTimeout(() => {
                window.location.href = '/account';
            }, 800);
        });
    }

    if (backToCartReviewBtn && reviewCard) {
        backToCartReviewBtn.addEventListener('click', () => {
            resetOrderRingState();
            reviewCard.classList.remove('is-open');
        });
    }

    // STEP 2 & 3: CONFIRM ORDER -> RING LOADER (3.5s) -> TICK & ORDER SUCCESSFUL
    if (confirmOrderBtn) {
        confirmOrderBtn.addEventListener('click', async () => {
            const activeUser = requireLoginForAction();
            if (!activeUser) return;

            if (currentCart.length === 0) {
                showToast('Your cart is empty. Please add items first.', 'error');
                return;
            }

            const customerName = (document.getElementById('reviewCustomerName')?.value || '').trim();
            const phone = (document.getElementById('reviewCustomerPhone')?.value || '').trim();
            const city = (document.getElementById('reviewCustomerCity')?.value || '').trim();
            const address = (document.getElementById('reviewCustomerAddress')?.value || '').trim();

            if (!customerName || !phone || !city || !address) {
                showToast('Please fill in your name, phone, city, and delivery address.', 'error');
                return;
            }

            confirmOrderBtn.disabled = true;
            if (reviewFormContent) reviewFormContent.style.display = 'none';
            resetOrderRingState();
            if (ringBox) ringBox.classList.add('is-visible');

            const startTime = Date.now();
            const total = currentCart.reduce((sum, item) => sum + parsePrice(item.price) * (item.qty || 1), 0);

            try {
                await fetch('/api/customer/update-address', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        email: activeUser.email,
                        fullName: customerName,
                        phone,
                        city,
                        address
                    })
                });

                const res = await fetch('/api/orders/create', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        email: activeUser.email,
                        customerName,
                        customerPhone: phone,
                        customerCity: city,
                        customerAddress: address,
                        items: currentCart,
                        total
                    })
                });
                const data = await res.json();

                const elapsed = Date.now() - startTime;
                const remainingDelay = Math.max(0, 3500 - elapsed);

                setTimeout(async () => {
                    if (!res.ok) {
                        if (ringEl) {
                            ringEl.classList.add('is-success');
                            ringEl.style.backgroundColor = '#dc2626';
                            ringEl.style.borderColor = '#dc2626';
                            ringEl.innerHTML = '<i class="fa-solid fa-xmark"></i>';
                        }
                        if (statusTitle) statusTitle.textContent = 'Order send nahi ho saka';
                        if (statusSub) statusSub.textContent = data.error || 'Failed to place order.';
                        confirmOrderBtn.disabled = false;
                        return;
                    }

                    writeJson(ACTIVE_SESSION_KEY, {
                        email: activeUser.email,
                        fullName: customerName,
                        phone,
                        city,
                        address
                    });

                    currentCart = [];
                    await syncCustomerStateFromSupabase();

                    if (ringEl) {
                        ringEl.classList.add('is-success');
                        ringEl.innerHTML = '<i class="fa-solid fa-check"></i>';
                    }
                    if (statusTitle) statusTitle.textContent = 'Order successful!';
                    if (statusSub) statusSub.textContent = `Order #${data.orderNumber} confirm ho gaya hai.`;
                }, remainingDelay);
            } catch (_) {
                setTimeout(() => {
                    if (ringEl) {
                        ringEl.classList.add('is-success');
                        ringEl.style.backgroundColor = '#dc2626';
                        ringEl.style.borderColor = '#dc2626';
                        ringEl.innerHTML = '<i class="fa-solid fa-xmark"></i>';
                    }
                    if (statusTitle) statusTitle.textContent = 'Network error';
                    if (statusSub) statusSub.textContent = 'Dobara koshish karein.';
                    confirmOrderBtn.disabled = false;
                }, 3000);
            }
        });
    }

    // Live Search & English Error Toast
    const searchForm = document.getElementById('headerSearchForm');
    const searchInput = document.getElementById('headerSearchInput');
    const productCards = Array.from(document.querySelectorAll('.product-card'));

    if (searchInput && productCards.length > 0) {
        searchInput.addEventListener('input', () => {
            const query = searchInput.value.trim().toLowerCase();
            productCards.forEach((card) => {
                const nameText = (card.querySelector('h5')?.textContent || '').toLowerCase();
                card.style.display = !query || nameText.includes(query) ? '' : 'none';
            });
        });
    }

    if (searchForm && searchInput && productCards.length > 0) {
        searchForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const query = searchInput.value.trim().toLowerCase();
            if (!query) {
                showToast('Please enter a product name to search.', 'error');
                return;
            }
            searchInput.dispatchEvent(new Event('input'));
            const anyVisible = productCards.some((card) => card.style.display !== 'none');
            if (!anyVisible) {
                showToast('No matching products found.', 'error');
            }
        });
    }

    // Categories Horizontal Scroll
    const categoriesTrack = document.getElementById('categoriesTrack');
    const scrollLeftBtn = document.getElementById('catScrollLeft');
    const scrollRightBtn = document.getElementById('catScrollRight');

    if (categoriesTrack && scrollLeftBtn && scrollRightBtn) {
        const scrollStep = 320;
        scrollLeftBtn.addEventListener('click', () => {
            categoriesTrack.scrollBy({ left: -scrollStep, behavior: 'smooth' });
        });
        scrollRightBtn.addEventListener('click', () => {
            categoriesTrack.scrollBy({ left: scrollStep, behavior: 'smooth' });
        });
    }
});