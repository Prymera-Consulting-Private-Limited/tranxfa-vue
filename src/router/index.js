import i18n from '@/i18n.js';
import { createRouter, createWebHistory } from 'vue-router'
import SignUpView from "@/views/SignUpView.vue";
import SignInView from "@/views/SignInView.vue";
import NProgress from 'nprogress'
import { createAuthGuard } from '@/router/guards.js'
import { useCustomerStore } from '@/stores/customer.js'
import { useCustomerUtils } from '@/composables/customer_utils.js'
import { PRODUCT } from '@/licensed_products.js'
import { offersProduct, productsSettled } from '@/composables/service_status.js'

// A page turn changes the page and nothing else. A filter, the sort and Clear
// all go back to the first page as they change, so the page moving alongside
// anything else is not a turn. Values compare as the url spells them: a star
// read off a fresh url is '5', and the view writes the same star as ['5'].
function isPageTurn(to, from) {
  const { page: toPage, ...toRest } = to.query ?? {}
  const { page: fromPage, ...fromRest } = from.query ?? {}
  if (String(toPage ?? '') === String(fromPage ?? '')) {
    return false
  }
  const keys = new Set([...Object.keys(toRest), ...Object.keys(fromRest)])
  return [...keys].every(key => String(toRest[key] ?? '') === String(fromRest[key] ?? ''))
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'signIn',
      component: SignInView,
      meta: {
        titleKey: 'routes.signIn',
        description: 'Login into your account',
      },
    }, {
      path: '/mfa',
      name: 'multiFactorAuth',
      component: () => import('@/views/MultifactorAuthenticationView.vue'),
      meta: {
        titleKey: 'routes.moreAuthenticationRequired',
        description: 'More authentication required',
      },
    }, {
      path: '/forgot-password',
      name: 'forgotPassword',
      component: () => import('@/views/ForgotPasswordView.vue'),
      meta: {
        titleKey: 'routes.forgotPassword',
        description: 'Forgot Password',
      },
    }, {
      path: '/reset-password/:token',
      props: route => ({ token: route.params.token }),
      name: 'resetPassword',
      component: () => import('@/views/ResetPasswordView.vue'),
      meta: {
        titleKey: 'routes.resetPassword',
        description: 'Reset Password',
      },
    }, {
      path: '/secure-login',
      name: 'authByOtp',
      component: () => import('@/views/AuthByOtp.vue'),
      meta: {
        titleKey: 'routes.secureLoginVerification',
        description: 'Verify your identity with a one-time password to continue securely.',
      },
    }, {
      path: '/sign-up',
      name: 'signUp',
      component: SignUpView,
      meta: {
        titleKey: 'routes.signUp',
        description: 'Register your account',
      },
    }, {
      path: '/workflow/onboarding',
      name: 'onboardingWorkflow',
      component: () => import('@/views/OnboardingWorkflowView.vue'),
      meta: {
        titleKey: 'routes.completeSignup',
        description: 'Complete your profile with us.',
      },
    }, {
      path: '/dashboard',
      name: 'dashboard',
      component: () => import('@/views/DashboardView.vue'),
      meta: {
        titleKey: 'routes.dashboard',
        description: '',
      },
    },
    // Hotels are licensed per installation and the API answers 404 without the
    // licence. The routes exist at all times now and carry the product they
    // need: the licence arrives from service-status a moment after launch, so
    // it cannot decide which routes to build (SD-1074). A deep link is judged
    // in the guard, once the answer has settled.
    ...([{
      path: '/travel/hotels',
      name: 'hotels',
      component: () => import('@/views/Travel/Hotels/IndexView.vue'),
      meta: {
        requiresProduct: PRODUCT.HOTELS,
        titleKey: 'routes.hotels',
        description: '',
        // Its filters, sort and page live on the url, so each tick is a
        // navigation that must not send the customer back to the top. A
        // page turn still does (scrollBehavior below).
        keepScroll: true,
      },
    }, {
      path: '/travel/hotel/:id/:slug',
      name: 'viewHotel',
      props: route => ({ id: route.params.id, slug: route.params.slug, search: route.query.search }),
      component: () => import('@/views/Travel/Hotels/HotelView.vue'),
      meta: {
        requiresProduct: PRODUCT.HOTELS,
        titleKey: 'routes.viewHotel',
        description: '',
      },
    }, {
      // The price held against a chosen rate, and what a booking is created from.
      path: '/travel/quote/:id',
      name: 'travelQuote',
      props: route => ({ quoteId: route.params.id }),
      component: () => import('@/views/Travel/Hotels/HotelQuoteView.vue'),
      meta: {
        requiresProduct: PRODUCT.HOTELS,
        titleKey: 'routes.yourPrice',
        description: '',
      },
    }, {
      // Bookings a customer already holds, as opposed to an attempt in flight.
      path: '/travel/bookings',
      name: 'travelBookings',
      component: () => import('@/views/Travel/Bookings/IndexView.vue'),
      meta: {
        requiresProduct: PRODUCT.HOTELS,
        titleKey: 'routes.yourBookings',
        description: '',
      },
    }, {
      // Where a payment is watched until it settles. Reachable on its own so a
      // provider can be pointed back at it, and so a customer who closed the tab
      // has somewhere to return to.
      path: '/travel/booking/:id/payment',
      name: 'travelPaymentStatus',
      props: route => ({ orderId: route.params.id }),
      component: () => import('@/views/Travel/Bookings/PaymentStatusView.vue'),
      meta: {
        requiresProduct: PRODUCT.HOTELS,
        titleKey: 'routes.yourPayment',
        description: '',
      },
    }, {
      // Reached once a quote becomes a real booking. The room is already held,
      // so leaving this page loses the payment, never the booking.
      path: '/travel/booking/:id/pay',
      name: 'travelBookingPayment',
      props: route => ({ orderId: route.params.id }),
      component: () => import('@/views/Travel/Bookings/PaymentView.vue'),
      meta: {
        requiresProduct: PRODUCT.HOTELS,
        titleKey: 'routes.payForYourBooking',
        description: '',
      },
    }, {
      path: '/travel/booking/:id',
      name: 'travelBooking',
      props: route => ({ orderId: route.params.id }),
      component: () => import('@/views/Travel/Bookings/ItemView.vue'),
      meta: {
        requiresProduct: PRODUCT.HOTELS,
        titleKey: 'routes.booking',
        description: '',
      },
    }]),
    // Flights (SD-2397): search, a quote that holds the price, then Pay, which
    // books the seats and asks for the money inside pay_by (SD-2408). Licensed
    // apart from hotels, so every route names FLIGHTS. The flat paths light no
    // tab by themselves, so a page that belongs under one names it in navItem.
    {
      path: '/travel/flights',
      name: 'flights',
      component: () => import('@/views/Travel/Flights/IndexView.vue'),
      meta: {
        requiresProduct: PRODUCT.FLIGHTS,
        titleKey: 'routes.flights',
        description: '',
        // SD-2450: its filters and sort live on the url, so each tick is a
        // navigation that must not send the customer back to the top.
        keepScroll: true,
      },
    }, {
      path: '/travel/flights/quote/:id',
      name: 'flightQuote',
      props: route => ({ quoteId: route.params.id }),
      component: () => import('@/views/Travel/Flights/QuoteView.vue'),
      meta: {
        requiresProduct: PRODUCT.FLIGHTS,
        titleKey: 'routes.yourFlight',
        description: '',
        navItem: 'flights',
      },
    }, {
      path: '/travel/flights/bookings',
      name: 'flightBookings',
      component: () => import('@/views/Travel/Flights/Bookings/IndexView.vue'),
      meta: {
        requiresProduct: PRODUCT.FLIGHTS,
        titleKey: 'routes.yourFlightBookings',
        description: '',
      },
    }, {
      path: '/travel/flights/booking/:id/payment',
      name: 'flightPaymentStatus',
      props: route => ({ orderId: route.params.id, product: PRODUCT.FLIGHTS }),
      component: () => import('@/views/Travel/Bookings/PaymentStatusView.vue'),
      meta: {
        requiresProduct: PRODUCT.FLIGHTS,
        titleKey: 'routes.yourPayment',
        description: '',
        navItem: 'flightBookings',
      },
    }, {
      path: '/travel/flights/booking/:id/pay',
      name: 'flightBookingPayment',
      props: route => ({ orderId: route.params.id, product: PRODUCT.FLIGHTS }),
      component: () => import('@/views/Travel/Bookings/PaymentView.vue'),
      meta: {
        requiresProduct: PRODUCT.FLIGHTS,
        titleKey: 'routes.payForYourFlight',
        description: '',
        navItem: 'flightBookings',
      },
    }, {
      path: '/travel/flights/booking/:id',
      name: 'flightBooking',
      props: route => ({ orderId: route.params.id }),
      component: () => import('@/views/Travel/Flights/Bookings/ItemView.vue'),
      meta: {
        requiresProduct: PRODUCT.FLIGHTS,
        titleKey: 'routes.flightBooking',
        description: '',
        navItem: 'flightBookings',
      },
    },
    {
      path: '/transfer/:quoteId',
      name: 'transferWizard',
      props: route => ({ id: route.params.quoteId }),
      component: () => import('@/views/Transfer/IndexView.vue'),
      meta: {
        titleKey: 'routes.sendMoney',
        description: '',
      },
    }, {
      path: '/pay/:transactionId',
      name: 'makePayment',
      props: route => ({ id: route.params.transactionId }),
      component: () => import('@/views/Transfer/PaymentView.vue'),
      meta: {
        titleKey: 'routes.makePayment',
        description: '',
      },
    }, {
      path: '/payment/cb/:transactionId',
      name: 'paymentCallback',
      props: route => ({ id: route.params.transactionId }),
      component: () => import('@/views/Transfer/PaymentCallbackView.vue'),
      meta: {
        titleKey: 'routes.processingPayment',
        description: '',
      },
    }, {
      path: '/transactions',
      name: 'transactions',
      component: () => import('@/views/Transaction/IndexView.vue'),
      meta: {
        titleKey: 'routes.transactions',
        description: '',
      },
    }, {
      path: '/transaction/:transactionId',
      name: 'viewTransaction',
      props: route => ({ id: route.params.transactionId }),
      component: () => import('@/views/Transaction/ItemView.vue'),
      meta: {
        titleKey: 'routes.transactions',
        description: '',
      },
    }, {
      // SD-2460. A page rather than a dialog: a 412 more_authentication_required
      // on Repeat sends the customer to MFA and back to this same url.
      path: '/transaction/:transactionId/send-again',
      name: 'sendAgain',
      props: route => ({ id: route.params.transactionId }),
      component: () => import('@/views/Transaction/SendAgainView.vue'),
      meta: {
        titleKey: 'routes.sendAgain',
        description: '',
      },
    }, {
      path: '/recipients',
      name: 'recipients',
      component: () => import('@/views/Recipient/IndexView.vue'),
      meta: {
        titleKey: 'routes.recipients',
        description: '',
      },
    }, {
      path: '/recipient/:id',
      name: 'viewRecipient',
      props: route => ({ id: route.params.id }),
      component: () => import('@/views/Recipient/ItemView.vue'),
      meta: {
        titleKey: 'routes.recipients',
        description: '',
      },
    }, {
      path: '/account-verification',
      name: 'accountVerification',
      component: () => import('@/views/AccountVerification/IndexView.vue'),
      meta: {
        titleKey: 'routes.accountVerification',
        description: '',
      },
    }, {
      path: '/account-verification/upload/:category',
      name: 'categoryView',
      props: route => ({ id: route.params.category }),
      component: () => import('@/views/AccountVerification/CategoryView.vue'),
      meta: {
        titleKey: 'routes.accountVerification',
        description: '',
      },
    }, {
      path: '/settings',
      name: 'settings',
      component: () => import('@/views/SettingsView.vue'),
      meta: {
        titleKey: 'routes.settings',
        description: '',
      },
    }, {
      path: '/devices',
      name: 'devices',
      component: () => import('@/views/DeviceView.vue'),
      meta: {
        titleKey: 'routes.devices',
        description: '',
      },
    },
    // The wallet's own runtime guard is the documented probe of GET
    // /wallet/subscription; the licence decides whether that probe happens.
    ...([{
      path: '/wallet',
      name: 'wallet',
      component: () => import('@/views/Wallet/IndexView.vue'),
      meta: {
        requiresProduct: PRODUCT.WALLETS,
        titleKey: 'routes.wallet',
        description: '',
      },
    }, {
      path: '/wallet/statement',
      name: 'walletStatement',
      component: () => import('@/views/Wallet/StatementView.vue'),
      meta: {
        requiresProduct: PRODUCT.WALLETS,
        titleKey: 'routes.walletStatement',
        description: '',
      },
    }]),
    {
      // Anything unmatched. Without this an unknown address rendered an
      // empty RouterView titled "Default Title".
      path: '/:pathMatch(.*)*',
      name: 'notFound',
      component: () => import('@/views/NotFoundView.vue'),
      meta: {
        titleKey: 'routes.pageNotFound',
        description: '',
      },
    }
  ],
  // Back and forward restore where the customer was; a new page starts at the
  // top, or at the anchor it asked for. A page that keeps what is chosen on it
  // in its own url (keepScroll) stays where it is when only that url changes,
  // unless the change is a page turn: the customer pressed Next at the foot of
  // the list, and the next page starts at its top. A list without a page never
  // turns one.
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) {
      return savedPosition
    }
    if (to.hash) {
      return { el: to.hash, top: 16 }
    }
    if (to.meta?.keepScroll && to.name === from.name && !isPageTurn(to, from)) {
      return false
    }
    return { top: 0 }
  },
})

const APP_NAME = import.meta.env.VITE_APP_NAME || 'RemitSo'

NProgress.configure({ showSpinner: false, trickleSpeed: 300 })

router.beforeEach((to, from, next) => {
  NProgress.start()
  next()
})

// Resolved inside the guard rather than at module load: the store needs the
// pinia the app installs, and this module is imported before that happens.
router.beforeEach((to) => {
  const guard = createAuthGuard({
    store: useCustomerStore(),
    // The interceptor's own 401 redirect would race the one this guard
    // returns and win without the redirect query.
    refresh: () => useCustomerUtils().refresh({skipAuthRedirect: true}),
  })
  return guard(to)
})

// A route that needs a licensed product waits for the first service-status
// answer, then is judged against it. Waiting is what makes a deep link honest:
// judged against an empty list, every product page would 404 on a cold start.
router.beforeEach(async (to) => {
  const product = to.meta?.requiresProduct
  if (! product) {
    return true
  }
  await productsSettled()

  return offersProduct(product) ? true : {name: 'notFound'}
})

router.beforeEach((to, from) => {
  // The tab title is copy too, so it comes from the catalogue and follows the
  // brand's language rather than staying English.
  document.title = to.meta?.titleKey ? i18n.global.t(to.meta.titleKey) : APP_NAME
})

router.afterEach(() => {
  NProgress.done()
})

export default router
