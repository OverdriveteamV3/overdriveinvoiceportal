This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Deployment targets

Later deploys and database pushes use [deploy.targets.json](deploy.targets.json):

- GitHub: `https://github.com/OverdriveteamV3/overdriveinvoiceportal.git`
- Vercel account: `overdriveteami7-3267` (`https://vercel.com/overdriveteami7-3267`), team `over-drive-host`, project `overdriveinvoiceportal`
- Supabase: `https://iyqayjplyujfjlobegze.supabase.co` (ref `iyqayjplyujfjlobegze`)

Set `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` and on that Vercel project. Do not commit those secrets.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Quote pipeline

`NEW_QUOTE_FLOW=1` shows the signed-in quote wizard at `/quote`. Leave it unset to keep the current request form and the $108 pre-quote deposit. Drafts stay off the pipeline until submit. Sending a quote from an intake requires a stack acknowledgment. The client signs the issued quote, then pays the deposit through Stripe or a recorded Zelle, Cash App, PayPal, or Venmo ledger payment. The browser return never marks an invoice paid. Included revision rounds stay at three; an extra round is a $25 invoice and a signed change order does not reset that counter. Draft reminders and quote expiry run from `/api/cron/reminders`.
