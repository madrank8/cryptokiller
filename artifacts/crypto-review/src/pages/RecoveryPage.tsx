import { useEffect } from "react";
import { Shield } from "lucide-react";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import { usePageMeta } from "@/hooks/usePageMeta";
import Breadcrumbs, { breadcrumbJsonLd } from "@/components/Breadcrumbs";

const sections = [
  { id: "immediate-steps", label: "Immediate Steps" },
  { id: "report-authorities", label: "Report to Authorities" },
  { id: "chargeback", label: "Chargeback & Bank Recovery" },
  { id: "recovery-scams", label: "Beware of Recovery Scams" },
  { id: "document-loss", label: "Document Your Loss" },
  { id: "legal-options", label: "Legal Options" },
  { id: "emotional-support", label: "Emotional Support" },
  { id: "prevention", label: "Prevention Going Forward" },
];

function SectionHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="text-xl md:text-2xl font-bold text-white mt-12 mb-4 scroll-mt-24">
      {children}
    </h2>
  );
}

export default function RecoveryPage() {
  const crumbs = [
    { label: "Home", href: "https://cryptokiller.org/" },
    { label: "Crypto Scam Recovery Guide", href: "https://cryptokiller.org/recovery" },
  ];

  usePageMeta({
    title: "Crypto Scam Recovery Guide — CryptoKiller",
    description: "Step-by-step recovery guide if you have lost crypto to a scam. Immediate actions, reporting authorities in every major jurisdiction, and how to avoid recovery scams.",
    canonical: "https://cryptokiller.org/recovery",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        breadcrumbJsonLd(crumbs),
        {
          "@type": "WebPage",
          "@id": "https://cryptokiller.org/recovery#webpage",
          url: "https://cryptokiller.org/recovery",
          name: "Crypto Scam Recovery Guide — CryptoKiller",
          description: "Step-by-step recovery guide if you have lost crypto to a scam. Immediate actions, reporting authorities in every major jurisdiction, and how to avoid recovery scams.",
          isPartOf: { "@type": "WebSite", name: "CryptoKiller", url: "https://cryptokiller.org" },
          inLanguage: "en",
        },
        {
          "@type": "FAQPage",
          "@id": "https://cryptokiller.org/recovery#faq",
          mainEntity: [
            {
              "@type": "Question",
              name: "I just sent crypto to a scam — is there any way to reverse it?",
              acceptedAnswer: { "@type": "Answer", text: "Blockchain transactions cannot be reversed by the protocol itself. However, if the destination wallet is hosted at a custodial exchange (Coinbase, Binance, Kraken, etc.) and you report quickly, law enforcement can sometimes freeze the funds before they are moved off-exchange. Report to the exchange, your local police, and your national fraud agency as soon as you can, today if possible. Getting money back is never guaranteed." },
            },
            {
              "@type": "Question",
              name: "Someone contacted me offering to recover my lost funds for a fee. Is this legitimate?",
              acceptedAnswer: { "@type": "Answer", text: "Almost certainly no. Recovery scammers target people who have already lost money, often using bought or stolen victim lists. Do not pay for recovery services or share bank details. If someone contacts you out of the blue claiming they can recover your funds, treat it as a second scam attempt and report it." },
            },
            {
              "@type": "Question",
              name: "The scammer is asking for a \"release fee\" to let me withdraw. Should I pay?",
              acceptedAnswer: { "@type": "Answer", text: "No. The FBI warns that a demand for taxes or fees to unlock your funds is a trap to take more money, and that paying will not release them. Stop paying, save the evidence, and report." },
            },
            {
              "@type": "Question",
              name: "Can I report the scam if I don't know the scammer's real identity?",
              acceptedAnswer: { "@type": "Answer", text: "Yes. Most scam reports start with only the platform name, wallet addresses, and communication evidence. Police cybercrime units are accustomed to working from this starting point. The more evidence you preserve — transaction IDs, screenshots, chat logs — the more useful your report is, even without knowing who is behind the operation." },
            },
            {
              "@type": "Question",
              name: "How long do I have to report?",
              acceptedAnswer: { "@type": "Answer", text: "Report today if you can. Your bank may still be able to stop or recall a transfer if you call quickly. Other deadlines depend on your country and how you paid. In the UK, claim a refund for a scam bank transfer within 13 months, and expect around 120 days for a card chargeback. In the US, a written credit card dispute must reach the card issuer within 60 days after the first bill with the charge was sent. You can still report an older scam to the police, but evidence gets harder to find as time passes." },
            },
          ],
        },
      ],
    },
  });

  useEffect(() => {
    if (window.location.hash) {
      const el = document.querySelector(window.location.hash);
      if (el) el.scrollIntoView({ behavior: "smooth" });
    }
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-50 font-sans selection:bg-red-900 selection:text-white">
      <SiteHeader activeNav="recovery" />

      <main className="container mx-auto px-4 py-10 max-w-4xl">
        <Breadcrumbs items={[
          { label: "Home", href: "/" },
          { label: "Crypto Scam Recovery Guide" },
        ]} />
        <div className="mb-10">
          <h1 className="text-4xl md:text-5xl font-black text-white mb-3">Recovery Guide</h1>
          <p className="text-slate-400 text-sm">
            A comprehensive resource for crypto scam victims &middot; Last Updated: December 24, 2026
          </p>
        </div>

        <div className="bg-red-950/30 border border-red-800/40 rounded-xl p-5 mb-10">
          <p className="text-red-300 text-sm font-semibold mb-2">Important Disclaimer</p>
          <p className="text-slate-300 text-sm leading-relaxed mb-3">
            CryptoKiller is not a law firm, financial advisor, or recovery service. This guide is provided for <strong className="text-white">informational purposes only</strong> and does not constitute legal or financial advice. Always consult qualified professionals for advice specific to your situation. Never pay upfront fees to anyone claiming they can recover your funds.
          </p>
          <p className="text-slate-300 text-sm leading-relaxed">
            The content on this website is for general informational and educational purposes only and should not be construed as professional advice. We make no warranties or guarantees regarding the accuracy, completeness, or currency of the information provided. For guidance specific to your situation, please consult a qualified professional in the relevant field.
          </p>
        </div>

        <nav className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 mb-10">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">Table of Contents</p>
          <ol className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {sections.map((s, i) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="text-sm text-slate-400 hover:text-red-400 transition-colors flex items-start gap-2"
                >
                  <span className="text-slate-600 shrink-0">{i + 1}.</span>
                  {s.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="prose-sm text-slate-300 leading-relaxed space-y-4">

          <SectionHeading id="immediate-steps">1. Immediate Steps</SectionHeading>
          <p>
            If you have recently fallen victim to a crypto scam, <strong className="text-white">time is critical</strong>. Acting fast gives you a better chance, but getting money back is never guaranteed. Follow these steps now:
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 my-6">
            {[
              { step: "1", title: "Stop All Payments", desc: "Do not send any more money, even if the scammer claims you need to pay fees, taxes, or insurance to unlock your funds. This is a common tactic to extract more money." },
              { step: "2", title: "Contact Your Bank", desc: "Call the number on your bank card now. In the UK, you can dial 159 to reach most banks. Say you have been scammed. Ask them to stop or recall the payment, protect your account, and explain how to claim a refund." },
              { step: "3", title: "Secure Your Accounts", desc: "If the scammer had access to your device, disconnect it from the internet and use a different one. Change passwords for your email, banking, and exchange accounts, and turn on two-factor authentication (2FA). Run a security scan before you use the first device again." },
              { step: "4", title: "Preserve All Evidence", desc: "Do this before you block anyone or delete anything. Take screenshots of the scam website, your transaction history, all messages and emails, and any social media ads that led you to the scam." },
              { step: "5", title: "Report to Authorities", desc: "File reports with your local police and the relevant national fraud agency (see Section 2 below). Ask for a crime reference number, as your bank may want it. Do not wait for it before you call your bank." },
              { step: "6", title: "Cut Contact with the Scammer", desc: "Once you have saved the messages, block the scammer everywhere. Do not tell them that you have reported them. They may come back with a new story or pose as a recovery agent." },
            ].map((item) => (
              <div key={item.step} className="bg-slate-900/60 border border-slate-800 rounded-xl p-4">
                <div className="flex items-start gap-3">
                  <span className="shrink-0 w-7 h-7 rounded-full bg-red-600 flex items-center justify-center text-white text-xs font-bold">{item.step}</span>
                  <div>
                    <p className="text-white font-semibold text-sm mb-1">{item.title}</p>
                    <p className="text-slate-400 text-xs leading-relaxed">{item.desc}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <SectionHeading id="report-authorities">2. Report to Authorities</SectionHeading>
          <p>
            Filing official reports is important, even if you believe recovery is unlikely. Reports help law enforcement build cases against scam networks and may lead to asset seizures that result in victim restitution. Below are the key agencies organized by region.
          </p>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">United States</h3>
          <ul className="list-disc pl-6 space-y-2 text-slate-400">
            <li><strong className="text-slate-200">FBI Internet Crime Complaint Center (IC3)</strong> - <a href="https://www.ic3.gov" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">ic3.gov</a> - The FBI&rsquo;s reporting site for online crime. Include transaction details, wallet addresses, and messages. IC3 will never contact you directly to ask for information or money, and it does not work with private recovery firms.</li>
            <li><strong className="text-slate-200">Federal Trade Commission (FTC)</strong> - <a href="https://reportfraud.ftc.gov" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">reportfraud.ftc.gov</a> - Report fraud and bad business practices. The FTC shares reports with law enforcement, but it cannot resolve your individual case.</li>
            <li><strong className="text-slate-200">Securities and Exchange Commission (SEC)</strong> - <a href="https://www.sec.gov/tcr" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">sec.gov/tcr</a> - For investment fraud or fake securities offers. Its whistleblower awards are not a way to get your losses back.</li>
            <li><strong className="text-slate-200">Commodity Futures Trading Commission (CFTC)</strong> - <a href="https://www.cftc.gov/complaint" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">cftc.gov/complaint</a> - For fraud involving crypto derivatives, futures, or commodity-related schemes.</li>
            <li><strong className="text-slate-200">State Attorney General</strong> - Search &ldquo;[your state] attorney general consumer complaint&rdquo; for your state&rsquo;s reporting portal.</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">United Kingdom</h3>
          <ul className="list-disc pl-6 space-y-2 text-slate-400">
            <li><strong className="text-slate-200">Report Fraud (England, Wales, Northern Ireland)</strong> - <a href="https://www.reportfraud.police.uk/" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">reportfraud.police.uk</a> - The national service for reporting fraud and cyber crime. It replaced Action Fraud. Report online or call 0300 123 2040.</li>
            <li><strong className="text-slate-200">Police Scotland</strong> - If you live in Scotland, call 101 instead.</li>
            <li><strong className="text-slate-200">Financial Conduct Authority (FCA)</strong> - <a href="https://www.fca.org.uk/consumers/report-scam" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">fca.org.uk</a> - Report an unauthorized firm or ask if a firm is genuine. Call 0800 111 6768.</li>
            <li><strong className="text-slate-200">Scam texts</strong> - Forward them to 7726. It is free.</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">European Union</h3>
          <ul className="list-disc pl-6 space-y-2 text-slate-400">
            <li><strong className="text-slate-200">Your national police</strong> - <a href="https://www.europol.europa.eu/report-a-crime/report-cybercrime-online" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">Europol&rsquo;s list by country</a> - Report to the police in your own country. Europol does not take reports from the public, but it links to each country&rsquo;s reporting page.</li>
            <li><strong className="text-slate-200">BaFin (Germany)</strong> - <a href="https://www.bafin.de/EN/verbraucherinnen-verbraucher/hilfe-kontakt/beschwerden-streitschlichtung/bei-bafin-beschweren/bei-bafin-beschweren_node_en.html" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">bafin.de</a> - Report a company that operates without authorization. BaFin cannot get your money back, so report the fraud to the police first. To block a German card or account, call 116 116.</li>
            <li><strong className="text-slate-200">AMF (France)</strong> - <a href="https://www.amf-france.org/en/warnings/retail-investors" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">amf-france.org</a> - France&rsquo;s financial markets authority. It publishes blacklists of unauthorized companies and websites. Call +33 1 53 45 62 00 (weekday mornings).</li>
            <li><strong className="text-slate-200">IOSCO I-SCAN (worldwide)</strong> - <a href="https://www.iosco.org/i-scan/" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">iosco.org</a> - Search warnings about investment firms from financial regulators around the world. Useful when a national regulator&rsquo;s website is down.</li>
            <li><strong className="text-slate-200">CySEC (Cyprus)</strong> - <a href="https://www.cysec.gov.cy/en-GB/investor-protection/non-approved-domains/" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">cysec.gov.cy</a> - If a platform claims to be regulated in Cyprus, check this list of websites that are not approved.</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Australia &amp; Asia-Pacific</h3>
          <ul className="list-disc pl-6 space-y-2 text-slate-400">
            <li><strong className="text-slate-200">Scamwatch (Australia)</strong> - <a href="https://www.scamwatch.gov.au/report-a-scam" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">scamwatch.gov.au</a> - Report all scams here, including investment scams. Run by the ACCC. Reports go to the National Anti-Scam Centre.</li>
            <li><strong className="text-slate-200">ReportCyber (Australia)</strong> - <a href="https://www.cyber.gov.au/submit-a-report" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">cyber.gov.au</a> - If money or accounts were stolen, use this to make a police report.</li>
            <li><strong className="text-slate-200">Moneysmart (Australia)</strong> - <a href="https://moneysmart.gov.au/check-and-report-scams/what-to-do-if-youve-been-scammed" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">moneysmart.gov.au</a> - Steps to take after a scam, from the financial regulator ASIC. It also has an <a href="https://moneysmart.gov.au/check-and-report-scams/investor-alert-list" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">investor alert list</a>.</li>
            <li><strong className="text-slate-200">Singapore Police Force</strong> - <a href="https://www.police.gov.sg/e-services/lodge-police-report" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">police.gov.sg</a> - Lodge a police report online. If you are not sure whether something is a scam, call the ScamShield Helpline on 1799 (24/7).</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Canada</h3>
          <ul className="list-disc pl-6 space-y-2 text-slate-400">
            <li><strong className="text-slate-200">Canadian Anti-Fraud Centre (CAFC)</strong> - <a href="https://antifraudcentre-centreantifraude.ca/report-signalez-eng.htm" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">antifraudcentre.ca</a> - Contact your local police first. Then report to the CAFC online or call 1-888-495-8501 (weekdays).</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Crypto-Specific Reporting</h3>
          <ul className="list-disc pl-6 space-y-2 text-slate-400">
            <li><strong className="text-slate-200">Report the scam platform directly to CryptoKiller</strong> - <a href="/report" className="text-red-400 hover:text-red-300 underline underline-offset-2">/report</a> - Your report feeds into our investigation database and helps warn other potential victims.</li>
            <li><strong className="text-slate-200">Report scam ads to the platform</strong> - If you were targeted via Facebook, Instagram, Google, YouTube, or TikTok ads, report the ad directly through the platform&rsquo;s ad reporting feature.</li>
            <li><strong className="text-slate-200">Report to the crypto exchange</strong> - If you sent funds through a legitimate exchange (Coinbase, Binance, Kraken, etc.), contact its support team through the official app or website. Say the transaction was fraud. They may be able to flag the receiving wallet.</li>
          </ul>

          <SectionHeading id="chargeback">3. Chargeback &amp; Bank Recovery</SectionHeading>
          <p>
            Your ability to recover funds depends heavily on <strong className="text-white">how you paid</strong>. Here&rsquo;s a realistic breakdown of recovery options by payment method:
          </p>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Credit Card Payments</h3>
          <div className="bg-green-950/20 border border-green-800/30 rounded-lg p-4 my-3">
            <p className="text-green-400 text-xs font-bold uppercase tracking-widest mb-2">Strongest Protection</p>
            <p className="text-slate-300 text-sm leading-relaxed">
              Credit cards usually give you the most protection. Call your card issuer now, say that a scammer tricked you, and ask to dispute the payment. <strong className="text-white">In the US</strong>, a written dispute must reach the issuer within 60 days after the first bill with the charge was sent. <strong className="text-white">In the UK</strong>, you usually have around 120 days for a chargeback. A refund is not guaranteed. If you used your card to buy crypto from a genuine exchange and then sent it to the scammer, a chargeback may fail, because the exchange delivered what you paid for. Report it anyway.
            </p>
          </div>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Debit Card Payments</h3>
          <div className="bg-amber-950/20 border border-amber-800/30 rounded-lg p-4 my-3">
            <p className="text-amber-400 text-xs font-bold uppercase tracking-widest mb-2">Some Protection</p>
            <p className="text-slate-300 text-sm leading-relaxed">
              Call your bank now. The rules depend on whether you made the payment yourself. <strong className="text-white">If someone else used your card or account:</strong> in the US, report a lost or stolen card within two business days of finding out, to keep your liability to $50 or less. Report any other payment that you did not make within 60 days of the statement that shows it. In the UK and EU, report it as soon as you notice, and no later than 13 months after the payment. <strong className="text-white">If you were tricked into paying:</strong> these rules may not cover you, but you can still ask your bank for a chargeback.
            </p>
          </div>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Bank Wire / SEPA Transfer</h3>
          <div className="bg-orange-950/20 border border-orange-800/30 rounded-lg p-4 my-3">
            <p className="text-orange-400 text-xs font-bold uppercase tracking-widest mb-2">Depends on Your Country</p>
            <p className="text-slate-300 text-sm leading-relaxed">
              Call the bank that sent the money now. Ask it to recall or reverse the payment, and report the scam to the police. <strong className="text-white">UK:</strong> banks must refund most people who were tricked into a UK bank transfer, up to &pound;85,000. Claim within 13 months. <a href="https://www.psr.org.uk/information-for-consumers/app-fraud-reimbursement-protections/" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">See the rules</a>. They do not cover international payments, crypto payments, or transfers to an account that you control, such as your own exchange account. <strong className="text-white">EU:</strong> banks must refund payments that you did not authorize. New rules approved in December 2026 will also cover scams where someone poses as your bank, but they do not apply yet. <strong className="text-white">US:</strong> ask your bank for a recall, then file at ic3.gov right away and include the bank details.
            </p>
          </div>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Cryptocurrency Payments</h3>
          <div className="bg-red-950/20 border border-red-800/30 rounded-lg p-4 my-3">
            <p className="text-red-400 text-xs font-bold uppercase tracking-widest mb-2">Very Low Recovery Chance</p>
            <p className="text-slate-300 text-sm leading-relaxed">
              Cryptocurrency transactions are <strong className="text-white">irreversible by design</strong>. There is no chargeback mechanism for on-chain transfers. However, you should still report to law enforcement, because stolen crypto is sometimes traced and frozen at an exchange. If you used an exchange or a crypto ATM, tell the operator that the payment was fraud and ask if it can be stopped. Keep all transaction hashes and wallet addresses as evidence.
            </p>
          </div>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Tips for Filing a Chargeback</h3>
          <ul className="list-disc pl-6 space-y-1.5 text-slate-400">
            <li>File as soon as possible. Delay can cost you the right to claim</li>
            <li>Tell your bank exactly what happened. If you made the payment yourself, say so, and say that a scammer tricked you. Call it fraud. Only call it &ldquo;unauthorized&rdquo; if you did not make or approve it</li>
            <li>Provide a written statement describing the scam with a clear timeline</li>
            <li>Include screenshots of the scam website, communications, and any fake trading dashboards</li>
            <li>Add your police report or crime reference number if you have one</li>
            <li>If your bank says no, make a formal complaint. If that fails, use the free official service: <a href="https://www.financial-ombudsman.org.uk/consumers/complaints-can-help/fraud-scams" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">Financial Ombudsman Service</a> (UK), <a href="https://www.afca.org.au/" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">AFCA</a> (Australia), or <a href="https://www.consumerfinance.gov/complaint/" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">CFPB</a> (US)</li>
            <li>In the US, the Fair Credit Billing Act (FCBA) covers credit card billing errors. Write to the issuer&rsquo;s address for billing inquiries, not the payment address</li>
            <li>In the UK, ask about Section 75 of the Consumer Credit Act if you paid by credit card for something that cost more than &pound;100 and up to &pound;30,000. It does not cover debit cards, and it is unlikely to help if you bought crypto from an exchange first</li>
          </ul>

          <SectionHeading id="recovery-scams">4. Beware of Recovery Scams</SectionHeading>
          <div className="bg-red-950/30 border border-red-800/40 rounded-xl p-5 my-4">
            <p className="text-red-300 font-bold mb-3">⚠️ CRITICAL WARNING</p>
            <p className="text-slate-300 text-sm leading-relaxed mb-3">
              After being scammed, you are at <strong className="text-white">high risk</strong> of being targeted by secondary &ldquo;recovery scams.&rdquo; Fraudsters purchase or steal victim lists and contact people who have already lost money, promising to recover their funds for a fee. <strong className="text-white">Treat every offer like this as a scam.</strong>
            </p>
            <p className="text-slate-300 text-sm leading-relaxed">
              Do not pay anyone who contacts you first, guarantees a result, or asks for a fee to release your money. Police and regulators do not charge victims. A real lawyer may charge for their time, but check them with the official bar or law society in your country before you pay.
            </p>
          </div>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">How Recovery Scams Work</h3>
          <p>
            Recovery scammers use several tactics to exploit victims who are desperate to get their money back:
          </p>
          <ul className="list-disc pl-6 space-y-2 text-slate-400 my-3">
            <li><strong className="text-slate-200">Cold calls or emails</strong> - They contact you claiming to be from a &ldquo;recovery agency,&rdquo; a law firm, or even a government body. They may reference your specific scam by name to appear credible.</li>
            <li><strong className="text-slate-200">Social media outreach</strong> - They respond to victims who post about their experience on forums, Reddit, Twitter, or scam reporting sites.</li>
            <li><strong className="text-slate-200">Fake law firms</strong> - They create professional-looking websites for non-existent law firms specializing in &ldquo;crypto recovery.&rdquo;</li>
            <li><strong className="text-slate-200">Advance-fee fraud</strong> - They request upfront &ldquo;processing fees,&rdquo; &ldquo;tax payments,&rdquo; or &ldquo;compliance deposits&rdquo; before they can &ldquo;release&rdquo; your recovered funds. These fees are stolen.</li>
            <li><strong className="text-slate-200">Impersonating authorities</strong> - They pose as FBI agents, Interpol officers, or financial regulators and claim they have seized the scammer&rsquo;s assets but need your cooperation (and a fee) to return them.</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Red Flags of a Recovery Scam</h3>
          <ul className="list-disc pl-6 space-y-1.5 text-slate-400">
            <li>They contact you first (legitimate services do not cold-call scam victims)</li>
            <li>They guarantee recovery of your funds</li>
            <li>They require upfront payment via crypto, wire transfer, or gift cards</li>
            <li>They pressure you to act quickly or maintain secrecy</li>
            <li>They cannot provide verifiable professional credentials or regulatory registrations</li>
            <li>They claim to be affiliated with law enforcement but use a Gmail/Yahoo email address</li>
            <li>Their website was registered recently (check via WHOIS lookup)</li>
          </ul>

          <SectionHeading id="document-loss">5. Document Your Loss</SectionHeading>
          <p>
            Thorough documentation is essential for police reports, bank disputes, insurance claims, and potential legal action. Create a dedicated folder (digital or physical) and gather the following:
          </p>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Evidence Checklist</h3>
          <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 my-3">
            <ul className="space-y-2.5">
              {[
                "Screenshots of the scam website (homepage, registration page, fake trading dashboard)",
                "All email correspondence with the scammer or their 'account managers'",
                "Chat/messaging records (WhatsApp, Telegram, phone call logs)",
                "Transaction records from your bank showing deposits to the scam platform",
                "Cryptocurrency transaction hashes (TXIDs) and wallet addresses",
                "Social media ads or posts that led you to the scam (screenshots with URLs)",
                "Any documents the scammer sent you (fake contracts, ID verification requests, tax forms)",
                "The scammer's phone numbers, email addresses, and messaging usernames",
                "Domain/website registration details (WHOIS records for the scam site)",
                "Your police report and crime reference number",
                "A written timeline of events: when you first encountered the scam, each deposit you made, when you realized it was fraud",
              ].map((item, i) => (
                <li key={i} className="flex items-start gap-3 text-sm">
                  <span className="shrink-0 w-5 h-5 rounded border border-slate-700 bg-slate-800 flex items-center justify-center text-slate-500 text-xs mt-0.5">✓</span>
                  <span className="text-slate-300">{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <p>
            <strong className="text-white">Tip:</strong> Use the Wayback Machine (<a href="https://web.archive.org" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">web.archive.org</a>) to capture snapshots of the scam website before it disappears. Scam sites are frequently taken down and relaunched under new names.
          </p>

          <SectionHeading id="legal-options">6. Legal Options</SectionHeading>
          <p>
            Legal recovery from crypto scams is challenging but not impossible, especially for larger losses. Here&rsquo;s what to consider:
          </p>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">When to Consult a Lawyer</h3>
          <ul className="list-disc pl-6 space-y-1.5 text-slate-400">
            <li>Your loss is large enough to justify the legal costs. Ask for a written fee estimate first</li>
            <li>You can identify the scammer or the company behind the scam (real names, registered entities)</li>
            <li>The scam operated through a regulated entity or used a real company&rsquo;s infrastructure</li>
            <li>You were targeted as part of a large-scale operation affecting many victims (potential class action)</li>
            <li>Your bank or card issuer denied your chargeback or fraud claim</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Types of Legal Action</h3>
          <ul className="list-disc pl-6 space-y-2 text-slate-400">
            <li><strong className="text-slate-200">Civil litigation</strong> - If the scammer&rsquo;s identity is known, a civil lawsuit for fraud and unjust enrichment may be possible. Courts can issue asset freezing orders (Mareva injunctions) to prevent the scammer from moving funds.</li>
            <li><strong className="text-slate-200">Class action / group litigation</strong> - If many victims were targeted by the same scam, a class action may be viable. These spread legal costs across multiple plaintiffs. Be careful in online victim groups, because recovery scammers look for people there.</li>
            <li><strong className="text-slate-200">Regulatory complaint</strong> - Filing with financial regulators (FCA, SEC, ASIC) can trigger formal investigations that lead to enforcement actions and, occasionally, victim restitution funds.</li>
            <li><strong className="text-slate-200">Blockchain tracing</strong> - Tracing can show where crypto went and support a police case, but it does not bring the money back. Be wary of anyone who offers it for a fee. Chainalysis, a large tracing firm, <a href="https://www.chainalysis.com/scams/" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">says it does not help individual victims</a> and that scammers use its name.</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Cross-Border Challenges</h3>
          <p>
            Most crypto scams operate across multiple jurisdictions, which complicates legal action. The scam website may be hosted in one country, the operators based in another, and the money routed through a third. International cooperation between law enforcement agencies is improving but remains slow. Focus your efforts on reporting to authorities in <strong className="text-white">your own country</strong> - they have the power to open a case for you, and they can work with police in other countries.
          </p>

          <SectionHeading id="emotional-support">7. Emotional Support</SectionHeading>
          <p>
            Being scammed is not just a financial loss — it can cause significant emotional distress including shame, anxiety, depression, and a loss of trust. <strong className="text-white">You are not alone, and this is not your fault.</strong> Professional scam operations are designed to deceive; they employ sophisticated psychological manipulation techniques that can fool anyone.
          </p>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Mental Health Resources</h3>
          <p>
            If you are thinking about suicide or feel unsafe, please contact someone now. In an emergency, call 911 (US and Canada), 999 (UK), 112 (EU), or 000 (Australia).
          </p>
          <ul className="list-disc pl-6 space-y-2 text-slate-400">
            <li><strong className="text-slate-200">988 (US and Canada)</strong> - Call or text 988 - Free crisis support, 24/7</li>
            <li><strong className="text-slate-200">Crisis text services</strong> - US: text HOME to 741741. UK: text SHOUT to 85258. Canada: text CONNECT to 686868. Ireland: text HOME to 50808</li>
            <li><strong className="text-slate-200">SAMHSA National Helpline (US)</strong> - Call 1-800-662-4357 - Free, confidential, 24/7. It refers you to local treatment and support groups.</li>
            <li><strong className="text-slate-200">Samaritans (UK and Ireland)</strong> - Call 116 123 (free, 24/7) - Emotional support for anyone in distress</li>
            <li><strong className="text-slate-200">Lifeline (Australia)</strong> - Call 13 11 14 or text 0477 13 11 14 - 24/7 crisis support</li>
            <li><strong className="text-slate-200">Beyond Blue (Australia)</strong> - Call 1300 22 4636 (24/7) - Free counseling for anxiety, depression, and related conditions</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Victim Support Organizations</h3>
          <ul className="list-disc pl-6 space-y-2 text-slate-400">
            <li><strong className="text-slate-200">Victim Support (England and Wales)</strong> - <a href="https://www.victimsupport.org.uk" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">victimsupport.org.uk</a> - Call 08 08 16 89 111 (free, 24/7). In Scotland, contact <a href="https://victimsupport.scot/" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">Victim Support Scotland</a> on 0800 160 1985</li>
            <li><strong className="text-slate-200">AARP Fraud Watch Network (US)</strong> - <a href="https://www.aarp.org/money/scams-fraud/helpline/" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">aarp.org</a> - Free helpline for scam victims and their families: 877-908-3360 (weekdays, 8 a.m. to 8 p.m. ET)</li>
            <li><strong className="text-slate-200">IDCARE (Australia &amp; NZ)</strong> - <a href="https://www.idcare.org" target="_blank" rel="noopener noreferrer" className="text-red-400 hover:text-red-300 underline underline-offset-2">idcare.org</a> - Free help if a scammer has your identity details. Call 1800 595 160 (Australia) or 0800 121 068 (New Zealand)</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Community Support</h3>
          <p>
            Talking to other victims can help you feel less alone. Ignore anyone there who offers to recover your money. Consider:
          </p>
          <ul className="list-disc pl-6 space-y-1.5 text-slate-400">
            <li>Reddit communities such as r/Scams and r/CryptoScams where victims share experiences</li>
            <li>Local support groups. Ask one of the organizations above if there is one near you</li>
            <li>Online forums hosted by consumer protection organizations in your country</li>
          </ul>
          <p className="mt-3">
            <strong className="text-white">Remember:</strong> Scam operators are sophisticated criminals running professional operations. They use psychological manipulation, fake social proof, and high-pressure tactics specifically designed to override rational decision-making. Falling for a scam does not reflect on your intelligence or character.
          </p>

          <SectionHeading id="prevention">8. Prevention Going Forward</SectionHeading>
          <p>
            While nothing can guarantee protection from all scams, following these practices will significantly reduce your risk:
          </p>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Before Investing in Any Crypto Platform</h3>
          <ul className="list-disc pl-6 space-y-1.5 text-slate-400">
            <li><strong className="text-slate-200">Check CryptoKiller first</strong> - Search our investigation database at <a href="/" className="text-red-400 hover:text-red-300 underline underline-offset-2">cryptokiller.org</a> to see if the platform has been flagged</li>
            <li><strong className="text-slate-200">Verify regulatory registration</strong> - Search for the firm on the regulator&rsquo;s own website (FCA, SEC, ASIC, etc.). Do not trust a registration number on the platform&rsquo;s site, because scammers copy the numbers of real firms. Check that the web address and phone number match too</li>
            <li><strong className="text-slate-200">Search for reviews independently</strong> - Look for reviews on multiple independent sites, not just testimonials on the platform&rsquo;s own website (which are almost always fabricated)</li>
            <li><strong className="text-slate-200">Research the team</strong> - Verify that the people behind the platform are real, with verifiable LinkedIn profiles and professional histories. Stock photos and AI-generated faces are common red flags</li>
            <li><strong className="text-slate-200">Check the domain age</strong> - Use a WHOIS lookup tool. A recently registered domain is a warning sign, but an older one does not prove that a site is safe</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">Warning Signs of a Crypto Scam</h3>
          <ul className="list-disc pl-6 space-y-1.5 text-slate-400">
            <li>Guaranteed returns or promises of specific profit percentages (&ldquo;earn 10% daily&rdquo;)</li>
            <li>Celebrity endorsements in social media ads (almost always fake)</li>
            <li>Pressure to invest quickly (&ldquo;limited spots available,&rdquo; &ldquo;offer expires today&rdquo;)</li>
            <li>A personal &ldquo;account manager&rdquo; contacts you after registration</li>
            <li>You cannot withdraw your funds, or are told to pay fees/taxes before withdrawal</li>
            <li>The platform is not listed on any recognized crypto exchange aggregator (CoinGecko, CoinMarketCap)</li>
            <li>Communication shifts from the platform to WhatsApp, Telegram, or personal phone calls</li>
            <li>You were referred by someone you met on a dating app or social media (common in &ldquo;pig butchering&rdquo; scams)</li>
          </ul>

          <h3 className="text-lg font-semibold text-white mt-6 mb-3">General Security Practices</h3>
          <ul className="list-disc pl-6 space-y-1.5 text-slate-400">
            <li>Use unique, strong passwords for every financial account (use a password manager)</li>
            <li>Enable two-factor authentication (2FA) on all exchange and banking accounts — preferably hardware keys or authenticator apps, not SMS</li>
            <li>Never share your seed phrase or private keys with anyone, for any reason</li>
            <li>Be deeply skeptical of unsolicited investment opportunities, especially those arriving via DM or ad</li>
            <li>Only use an exchange that your own country&rsquo;s regulator lists as registered or authorized, and store large holdings in a hardware wallet</li>
          </ul>
        </div>

        <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-6 mt-12 mb-6">
          <p className="text-white font-semibold text-sm mb-2">Need to report a scam to CryptoKiller?</p>
          <p className="text-slate-400 text-sm mb-4">Your report helps us investigate scam platforms and warn others. You can report without giving your name or email address.</p>
          <a href="/report" className="inline-flex items-center gap-2 bg-red-600 hover:bg-red-700 transition-colors text-white font-bold px-6 py-2.5 rounded-lg text-sm">
            Submit a Scam Report
          </a>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
