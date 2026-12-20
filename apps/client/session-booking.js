// Scheduling requests can sync offline. A purchase needs a saved request and a live
// connection, because the server checks the price before opening Stripe.
const CHECKOUT_REQUEST_KEY = 'coachsbc-checkout-request';

const Booking = {
  returned: '',
  returnId: '',

  money: cents => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)} USD`,
  countLabel: (count = 1) => `${count} session${count === 1 ? '' : 's'}`,
  offers: () => client().offers || [],
  // The server works out the same price before it opens Stripe.
  price: (offer, count) => (offer.discounts || []).filter(step => count >= step.sessions).pop() || offer,
  selectedOffer() {
    const id = document.querySelector('#sr-picker input:checked')?.value;
    return id ? this.offers().find(offer => offer.id === id) : undefined;
  },

  options() {
    const offers = this.offers();
    if (!offers.length) return '';
    const detail = offer => [
      `${this.money(offer.unitAmount)}${offer.maximum > 1 ? ' a session' : ''}`,
      offer.template && this.countLabel(offer.template.total),
      offer.minimum > 1 && `${offer.minimum} session minimum`,
      offer.coachNames.length && `with ${offer.coachNames.join(' or ')}`,
      ...(offer.discounts || []).map(step => `${step.percentOff}% off ${step.sessions} or more`),
    ].filter(Boolean).join(' · ');
    return `<fieldset id="sr-picker" onchange="Booking.update(true)">
      <legend>What would you like to do?</legend>
      <div class="booking-options">
        <label><input type="radio" name="offer" value="" checked>
          <span><b>Request times only</b><small>Use sessions you already have</small></span></label>
        ${offers.map(offer => `<label><input type="radio" name="offer" value="${E(offer.id)}">
          <span><b>Buy ${E(offer.name)}</b><small>${E(detail(offer))}</small></span></label>`).join('')}
      </div>
    </fieldset>`;
  },

  count() {
    const value = document.getElementById('sr-count').valueAsNumber;
    const { minimum = 1, maximum = 52 } = this.selectedOffer() || {};
    // A package sold once. The box shows how many sessions are in it.
    if (maximum === 1) return 1;
    return Number.isInteger(value) && value >= minimum && value <= maximum ? value : 0;
  },

  update(changedOffer = false) {
    const offer = this.selectedOffer();
    const field = document.getElementById('sr-count');
    const { minimum = 1, maximum = 52 } = offer || {};
    const included = offer?.template?.total;
    const wasFixed = field.disabled;
    Object.assign(field, { min: minimum, max: maximum, disabled: maximum === 1 });
    if (changedOffer && (maximum === 1 || wasFixed || !(field.valueAsNumber >= minimum))) field.value = included || minimum;
    const count = this.count();
    const { unitAmount, percentOff } = offer ? this.price(offer, count) : {};
    document.getElementById('sr-total').textContent = !count ? `Choose between ${minimum} and ${maximum} sessions.`
      : included ? `${this.countLabel(included)} for ${this.money(unitAmount)}`
      : offer ? `${this.countLabel(count)} × ${this.money(unitAmount)} = ${this.money(unitAmount * count)}${percentOff ? ` (${percentOff}% off)` : ''}`
      : 'Your coach will confirm the schedule.';
    document.getElementById('sr-terms').hidden = !offer;
    document.getElementById('sr-consent').required = !!offer;
    document.getElementById('sr-send').textContent = offer ? 'Continue to payment' : 'Send request';
  },

  history() {
    return sessionRequests().slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).map(r => {
      const count = r.sessionCount || 1;
      const unpaid = r.purchasePackage && !r.paidAt;
      const confirming = unpaid && this.returned === 'success' && r.id === this.returnId;
      const status = r.status === 'dismissed' ? 'Closed'
        : confirming ? 'Confirming payment' : unpaid ? 'Not paid yet'
        : r.status === 'scheduled' || r.scheduledCount >= count ? 'Scheduled'
        : r.scheduledCount ? `${r.scheduledCount} of ${count} scheduled` : 'Waiting on coach';
      return `<div class="list-row-block">
        <div class="split">
          <div><b>${E([this.countLabel(r.paidAt ? count : r.sessionsIncluded || count), r.packageName].filter(Boolean).join(' · '))}</b>
            ${r.paidAt ? '<span class="good"> · Paid</span>' : ''}
            ${r.preferredTimes ? `<div>${E(r.preferredTimes)}</div>` : ''}
            ${r.message ? `<div class="muted small">${E(r.message)}</div>` : ''}
            <div class="muted small">Sent ${fmt(r.createdAt)}</div>
          </div>
          <span class="pill ${r.status === 'open' && status !== 'Scheduled' ? 'pending-pill' : ''}">${E(status)}</span>
        </div>
        ${unpaid && !confirming && r.status === 'open' ? `<button type="button" class="btn btn-sm mt" data-request="${E(r.id)}" onclick="Booking.pay(this.dataset.request, this)">Pay ${this.money(r.unitAmount * count)}</button>` : ''}
      </div>`;
    }).join('');
  },

  notice() {
    if (!this.returned) return '';
    if (sessionRequests().some(r => r.id === this.returnId && r.paidAt)) return 'Payment received. Your sessions are ready, and your coach will confirm the times.';
    return this.returned === 'success' ? 'Stripe is confirming your payment. Press Refresh in a minute before you try again.'
      : 'You haven’t been charged. Your request is saved below if you want to finish paying.';
  },

  render() {
    const notice = this.notice();
    return `<section class="card mb booking">
      <div class="card-head"><h2>Book sessions</h2>
        ${packages().length ? `<span class="pill">${E(this.countLabel(client().sessionsRemaining))} remaining</span>` : ''}
      </div>
      ${notice ? `<p class="notice" role="status">${notice}</p>` : ''}
      <form onsubmit="Booking.submit(event)">
        ${this.options()}
        <div class="booking-details">
          <label class="field"><span>Number of sessions</span>
            <input id="sr-count" type="number" inputmode="numeric" min="1" max="52" step="1" value="1" required oninput="Booking.update()">
          </label>
          <label class="field"><span>Preferred times</span><input id="sr-times" maxlength="300" placeholder="e.g. Tue evenings, Sat after 2pm"></label>
        </div>
        <label class="field"><span>Message (optional)</span><textarea id="sr-message" maxlength="2000" placeholder="Anything your coach should know..."></textarea></label>
        <label class="booking-consent mb" id="sr-terms" hidden><input id="sr-consent" type="checkbox">
          <span>I agree to the <a href="/terms.html" target="_blank" rel="noopener">Terms</a> and have read the
          <a href="/refund-policy.html" target="_blank" rel="noopener">Cancellation &amp; Refund Policy</a>. Cancel at least 24 hours before a session for a full refund of that session.</span></label>
        <p class="mb" id="sr-total" aria-live="polite">Your coach will confirm the schedule.</p>
        <button class="btn btn-primary" id="sr-send">Send request</button>
      </form>
      <div id="sr-history">${this.history()}</div>
    </section>`;
  },

  submit(event) {
    event.preventDefault();
    const offer = this.selectedOffer();
    const sessionCount = this.count();
    if (!sessionCount) return toast('Check the number of sessions.', 'bad');
    const preferredTimes = document.getElementById('sr-times').value.trim();
    const message = document.getElementById('sr-message').value.trim();
    const request = { id: uid(), sessionCount, preferredTimes, message };
    if (offer) {
      return this.pay(request.id, document.getElementById('sr-send'), {
        ...request, packageId: offer.id, unitAmount: this.price(offer, sessionCount).unitAmount, consent: document.getElementById('sr-consent').checked,
      });
    }
    if (!preferredTimes && !message) return toast('Add a preferred time or message.', 'bad');
    return syncChanges({ sessionRequests: [request] }, 'Session request sent to your coach.');
  },

  async pay(requestId, button, newRequest) {
    if (State.busy) return;
    const code = State.code;
    State.busy = true;
    button.disabled = true;
    try {
      if (newRequest) {
        const result = await window.clientApi.workspacePut(code, { changes: { sessionRequests: [newRequest] } });
        if (code !== State.code) return;
        State.data = result.data;
      }
      const result = await window.clientApi.sessionCheckout(code, requestId);
      if (code !== State.code) return;
      if (!result.url) {
        // Another tab already paid for this request.
        State.data = (await window.clientApi.workspaceGet(code)).data;
        renderShell();
        return toast(result.status === 'paid' ? 'This request is already paid.' : `Payment status: ${result.status}.`);
      }
      if (!/^https:\/\/checkout\.stripe\.com\//.test(result.url)) throw new Error('We couldn’t open checkout. Please try again.');
      try { sessionStorage.setItem(CHECKOUT_REQUEST_KEY, requestId); } catch {}
      // Going back from Stripe should show the saved request, not the filled-in form.
      if (newRequest) renderShell();
      location.assign(result.url);
    } catch (error) {
      if (code !== State.code) return;
      if (newRequest && sessionRequests().some(r => r.id === requestId)) renderShell();
      toast(error.message || 'We couldn’t open checkout. Try again when you’re connected.', 'bad');
    } finally {
      State.busy = false;
      button.disabled = false;
    }
  },

  async handleReturn() {
    const url = new URL(location.href);
    const status = url.searchParams.get('checkout');
    if (!['success', 'cancelled'].includes(status)) return;
    url.searchParams.delete('checkout');
    history.replaceState(null, '', url);
    State.view = 'sessions';
    this.returned = status;
    try { this.returnId = sessionStorage.getItem(CHECKOUT_REQUEST_KEY) || ''; } catch {}
    if (!State.code) return;
    try {
      // Asks Stripe directly, so the sessions appear even if its message to us is late.
      if (status === 'success' && this.returnId) await window.clientApi.sessionCheckout(State.code, this.returnId);
    } catch {}
    try { State.data = (await window.clientApi.workspaceGet(State.code)).data; } catch {}
  },
};
