import {
  Calculator,
  FileText,
  Wrench,
  DollarSign,
  GraduationCap,
  Calendar,
  Download,
  ExternalLink,
  BookOpen,
  Video,
  Receipt,
  Building2,
  Smartphone,
  type LucideIcon,
} from "lucide-react"

export interface Resource {
  title: string
  description: string
  href: string
  isExternal: boolean
  icon?: LucideIcon
  downloadable?: boolean
}

export interface ResourceCategory {
  id: string
  title: string
  description: string
  icon: LucideIcon
  items: Resource[]
}

// Pinned tools - most frequently accessed by agents
export const pinnedTools: Resource[] = [
  {
    title: "Rate Calculator",
    description: "Instant title & escrow estimates",
    href: "/#tools",
    isExternal: false,
    icon: Calculator,
  },
  {
    title: "Prop 19 Calculator",
    description: "Property tax savings",
    href: "/resources/prop-19-calculator",
    isExternal: false,
    icon: Calculator,
  },
  {
    title: "Blank Forms",
    description: "Downloadable forms",
    href: "/resources/forms",
    isExternal: false,
    icon: FileText,
  },
  {
    title: "Apps & Downloads",
    description: "All three PCT apps in one place",
    href: "/resources/apps",
    isExternal: false,
    icon: Smartphone,
  },
  {
    title: "PCT Title Toolbox",
    description: "Agent toolkit",
    href: "https://www.pcttitletoolbox.com/",
    isExternal: true,
    icon: Wrench,
  },
  {
    title: "TitlePro 247",
    description: "24/7 ordering",
    href: "https://www.pct247.com/",
    isExternal: true,
    icon: ExternalLink,
  },
]

// All resource categories for the main hub
export const resourceCategories: ResourceCategory[] = [
  {
    id: "calculators",
    title: "Calculators",
    description: "Estimate costs and savings instantly",
    icon: Calculator,
    items: [
      {
        title: "Rate Calculator",
        description: "Get instant title, escrow, and closing cost estimates for all California counties",
        href: "/#tools",
        isExternal: false,
      },
      {
        title: "Prop 19 Calculator",
        description: "Estimate property tax savings under Proposition 19 for homeowners 55+, disabled, or disaster victims",
        href: "/resources/prop-19-calculator",
        isExternal: false,
      },
    ],
  },
  {
    id: "forms",
    title: "Forms & Documents",
    description: "Downloadable forms and client materials",
    icon: FileText,
    items: [
      {
        title: "Blank Forms",
        description: "Downloadable affidavits, deeds, liens, POAs, reconveyances, and more",
        href: "/resources/forms",
        isExternal: false,
        downloadable: true,
      },
      {
        title: "Educational Booklets",
        description: "In-depth guides on title, escrow, and the closing process",
        href: "/resources/booklets",
        isExternal: false,
        downloadable: true,
      },
      {
        title: "Informational Flyers",
        description: "95+ printable flyers covering title, escrow, and property taxes",
        href: "/resources/flyers",
        isExternal: false,
        downloadable: true,
      },
    ],
  },
  {
    id: "fees",
    title: "Reference Tools",
    description: "Recording fees, transfer taxes, and rate info",
    icon: DollarSign,
    items: [
      {
        title: "Utilities Directory",
        description: "Find city utilities, county recorder offices and tax assessor links",
        href: "/utilities",
        isExternal: false,
      },
      {
        title: "Recording Fees",
        description: "Fee tables by California county",
        href: "/resources/recording-fees",
        isExternal: false,
      },
      {
        title: "City Transfer Tax",
        description: "Transfer tax rates for all 58 California counties",
        href: "/resources/transfer-tax",
        isExternal: false,
      },
      {
        title: "Supplemental Taxes",
        description: "Understanding California supplemental property tax assessments",
        href: "/resources/supplemental-taxes",
        isExternal: false,
      },
      {
        title: "Common Title Terms",
        description: "200+ real estate and title industry definitions",
        href: "/resources/glossary",
        isExternal: false,
      },
      {
        title: "Rate Book",
        description: "Download our Schedule of Title Fees and Refinance Ratesheet",
        href: "/resources/rate-book",
        isExternal: false,
        downloadable: true,
      },
    ],
  },
  {
    id: "tools",
    title: "External Tools",
    description: "Online tools to streamline your workflow",
    icon: Wrench,
    items: [
      {
        title: "Apps & Downloads",
        description: "Download Agent ONE, PCT Property Pro and Title Toolbox for Apple and Android",
        href: "/resources/apps",
        isExternal: false,
      },
      {
        title: "PCT Property Pro Mobile App",
        description: "Smart prospecting & lead gen — Walking Farm®, Farm Alerts, and property reports across 3,000+ counties",
        href: "/resources/mobile-app",
        isExternal: false,
      },
      {
        title: "PCT Title Toolbox",
        description: "Comprehensive agent toolkit",
        href: "https://www.pcttitletoolbox.com/",
        isExternal: true,
      },
      {
        title: "TitlePro 247",
        description: "24/7 online title order management",
        href: "https://www.pct247.com/",
        isExternal: true,
      },
      {
        title: "Pacific Coast Agent",
        description: "Agent portal for orders and documents",
        href: "https://www.pacificcoastagent.com/",
        isExternal: true,
      },
      {
        title: "Training Center",
        description: "Video tutorials for PCT tools",
        href: "/resources/training",
        isExternal: false,
      },
    ],
  },
  {
    id: "education",
    title: "Education",
    description: "Title and escrow fundamentals",
    icon: GraduationCap,
    items: [
      { title: "What Is Title Insurance?", description: "Introduction to title insurance", href: "/learn/what-is-title-insurance", isExternal: false },
      { title: "What Is Escrow?", description: "Learn how escrow works", href: "/learn/what-is-escrow", isExternal: false },
      { title: "Life of a Title Search", description: "Follow the title search process", href: "/learn/life-of-title-search", isExternal: false },
    ],
  },
  {
    id: "calendars",
    title: "Calendars",
    description: "Recording holidays and rescission dates",
    icon: Calendar,
    items: [
      { title: "Recorders Holiday Calendar", description: "County recorder office closures and holidays", href: "/notices/recorders-calendar", isExternal: false },
      { title: "Rescission Calendar", description: "Look up right of rescission dates", href: "/notices/rescission-calendar", isExternal: false },
    ],
  },
]

// Quick links for the toolbar
export const quickAccessLinks = [
  {
    label: "Rate Calculator",
    href: "/#tools",
    isExternal: false,
  },
  {
    label: "Prop 19 Calculator",
    href: "/resources/prop-19-calculator",
    isExternal: false,
  },
  {
    label: "Blank Forms",
    href: "/resources/forms",
    isExternal: false,
  },
  {
    label: "PCT Toolbox",
    href: "https://www.pcttitletoolbox.com/",
    isExternal: true,
  },
]

// Form categories with full form details — filenames match documents.pct.com/industry-documents/blank-forms/
export const formCategories = [
  {
    id: "affidavits",
    name: "Affidavits",
    description: "14 forms",
    forms: [
      { name: "Acknowledgment", file: "Acknowledgment.pdf" },
      { name: "Affidavit of Death – CP w/ Rt of Surv – Dom Partner", file: "%232Aff_Death-CP_Rt_Surv-DomPart.pdf" },
      { name: "Affidavit of Death – CP w/ Rt of Surv – Spouse", file: "%233Aff_Death-CP_Rt_Surv.pdf" },
      { name: "Affidavit of Death – Joint Tenancy", file: "%234Aff_Death-JT.pdf" },
      { name: "Affidavit of Death – Joint Tenancy – Dom Partner", file: "%235Aff_Death-JT-DomPart.pdf" },
      { name: "Affidavit of Death – Joint Tenancy – Spouse", file: "%236Aff_Death-JT-Spouse.pdf" },
      { name: "Affidavit of Death – Trustee", file: "%237Aff_Death-Trustee.pdf" },
      { name: "Affidavit – Succeed to CP – Surviving Dom Partner", file: "%238Aff_Death-Succeed-DomPartner.pdf" },
      { name: "Affidavit – Succeed to CP – Surviving Spouse", file: "%239Aff_Death-Succeed-Spouse.pdf" },
      { name: "Affidavit – Uninsured Deed", file: "%2310Uninsured_Deed-Affidavit.pdf" },
      { name: "Affidavit of Forgery", file: "%2311AffidavitForgery.pdf" },
      { name: "Blank Form (with recording block)", file: "%2312Blank_Form.pdf" },
      { name: "CC&R's – Notice Form", file: "%2313CC%26RsNoticeForm.pdf" },
      { name: "Revocable Transfer On Death", file: "Revocation-of-Revocable-Transfer-on-Death-Deed_.pdf" },
    ],
  },
  {
    id: "change-ownership",
    name: "Change of Ownership",
    description: "3 forms",
    forms: [
      { name: "Change of Ownership Statement", file: "%2314ChangeOfOwnershipStmt.pdf" },
      { name: "Preliminary Change of Ownership Report", file: "%2315PrelimChangeOfOwnershipRpt.pdf" },
      { name: "Cover Sheet for Recording", file: "%2316Cover_sheet.pdf" },
    ],
  },
  {
    id: "deeds",
    name: "Deeds & Related",
    description: "22 forms",
    forms: [
      { name: "Deed of Trust", file: "%2317Trust_Deed.pdf" },
      { name: "Deed of Trust – Assignment", file: "%2318Trust_Deed-Assign.pdf" },
      { name: "Deed of Trust – Death of Beneficiary", file: "%2319Trust_Deed-DeathOfBeneficiary.pdf" },
      { name: "Deed of Trust – Substitution of Trustee", file: "%2320Trust_Deed-Sub_Trustee.pdf" },
      { name: "Community Property w/ Right of Survivorship", file: "%2321Deed-CPSurvivorship.pdf" },
      { name: "Corporation as Grantor", file: "%2322Deed-Corporation.pdf" },
      { name: "Deed in Lieu of Foreclosure", file: "%2323Deed_in_lieu-EstopLang.pdf" },
      { name: "Estoppel Affidavit", file: "%2324Deed_in_lieu-EstopAff.pdf" },
      { name: "Grant Deed", file: "%2325Deed-Grant.pdf" },
      { name: "Inter-Domestic Partner Deed", file: "%2326Deed-InterDomesticPart.pdf" },
      { name: "Interspousal Grant Deed", file: "%2327Deed-Interspousal.pdf" },
      { name: "Joint Tenancy Grant Deed", file: "%2328Deed-JointTenancy.pdf" },
      { name: "Partnership as Grantor", file: "%2329Deed-Partnership.pdf" },
      { name: "Quitclaim Deed", file: "%2330Deed-Quitclaim.pdf" },
      { name: "High Liability Approval", file: "%2331PolicyApproval.pdf" },
      { name: "Homestead – Abandonment", file: "%2332Homestead-Abandon%20%281%29.pdf" },
      { name: "Homestead Declaration – Individual", file: "%2333Homestead_Dec-Indiv.pdf" },
      { name: "Homestead Declaration – Spouses", file: "%2334Homestead_Dec-Spouses.pdf" },
      { name: "Judgment – Cancel Erroneous Satisfaction", file: "%2335Judgment-Cancel_Satis.pdf" },
      { name: "Judgment – Release of Property", file: "%2336Judgment-Release.pdf" },
      { name: "Jurat", file: "%2337Jurat.pdf" },
    ],
  },
  {
    id: "mechanics-liens",
    name: "Mechanic's Liens",
    description: "7 forms",
    forms: [
      { name: "Notice of Completion", file: "%2338-2-NoticeofCompletion.pdf" },
      { name: "Request for Approval", file: "%2339ML-Indem_Appr%28Computer%29.pdf" },
      { name: "Questionnaire – Loss of Priority", file: "%2338ML-Not_Completion.pdf" },
      { name: "Questionnaire – Waiver of Lien Period", file: "%2340ML-WOLP_questionnaire%28Computer%29.pdf" },
      { name: "Release", file: "%2341ML-Release.pdf" },
      { name: "Release (Partial)", file: "%2342ML-Partial_Rel.pdf" },
      { name: "Mortgage – Release", file: "%2343Mortgage-Release.pdf" },
    ],
  },
  {
    id: "notes",
    name: "Notes & Payoff",
    description: "8 forms",
    forms: [
      { name: "Interest Extra", file: "%2344Note-Int_Extra.pdf" },
      { name: "Interest Included", file: "%2345Note-Int_Incl.pdf" },
      { name: "Payment Schedule", file: "%2346Note-Payment_Schedule.pdf" },
      { name: "Straight Note", file: "%2347Note-Straight.pdf" },
      { name: "Owner's Affidavit", file: "%2348OwnersAffidavit.pdf" },
      { name: "Owner's Declaration", file: "%2349OwnersDeclaration.pdf" },
      { name: "Payoff Demand Statement", file: "%2350PayoffDemandStatement.pdf" },
      { name: "Payoff – Rejected by Lender", file: "%2351Payoff_Rejected.pdf" },
    ],
  },
  {
    id: "power-of-attorney",
    name: "Power of Attorney",
    description: "4 forms",
    forms: [
      { name: "Confirm Authority", file: "%2352PofA-Confirm_auth.pdf" },
      { name: "Revocation", file: "%2353PofA-Revocation.pdf" },
      { name: "Special", file: "%2354PofA-Special.pdf" },
      { name: "Statutory", file: "%2355PofA-Statutory.pdf" },
    ],
  },
  {
    id: "reconveyances",
    name: "Reconveyances",
    description: "8 forms",
    forms: [
      { name: "Declaration – 2941.7 Bond", file: "%2356Declaration-2941.7_bond.pdf" },
      { name: "Declaration – 2941.7(f) Bond (w/ Sub of Trustee)", file: "%2357Declaration-2941.7%28f%29_bond.pdf" },
      { name: "Full Reconveyance", file: "%2358Recon-Full.pdf" },
      { name: "Partial Reconveyance", file: "%2359Recon-Partial.pdf" },
      { name: "Request for Full Reconveyance", file: "%2360Recon-Req-Full.pdf" },
      { name: "Request for Partial Reconveyance", file: "%2361Recon-Req-Partial.pdf" },
      { name: "Rescission", file: "%2362Recon-Rescission.pdf" },
      { name: "Substitution of Trustee and Reconveyance", file: "%2363Recon-SubAndRecon.pdf" },
    ],
  },
  {
    id: "releases",
    name: "Releases & Subordinations",
    description: "8 forms",
    forms: [
      { name: "Notice", file: "%2364ReleaseOblig-Notice.pdf" },
      { name: "Full Release of Obligation", file: "%2365ReleaseOfObligation.pdf" },
      { name: "Partial Release of Obligation", file: "%2366ReleaseOfObligation-Partial%20%281%29.pdf" },
      { name: "Rescission", file: "%2367ReleaseOblig-Rescission.pdf" },
      { name: "Statement of Information", file: "%2368StatementOfInformation.pdf" },
      { name: "Subordination – CLTA Form A", file: "%2369Subordination-Form_A.pdf" },
      { name: "Subordination – CLTA Form D", file: "%2370Subordination-Form_D.pdf" },
      { name: "Subordination – Lien to TD", file: "%2371Subordination-lien_to_TD.pdf" },
    ],
  },
  {
    id: "trusts",
    name: "Trusts",
    description: "3 forms",
    forms: [
      { name: "Certification of Trust", file: "%2372Trust-Certification.pdf" },
      { name: "Affidavit of Successor Trustee", file: "%2373Trust-AffidavitSuccessor.pdf" },
      { name: "Uninsured Deed – Affidavit", file: "%2374Uninsured_Deed-Affidavit%20%281%29.pdf" },
    ],
  },
]

// Educational booklets
export const booklets = [
  {
    id: "home-buyers-guide",
    title: "Home Buyer's & Seller's Guide to Title & Escrow",
    description: "A comprehensive guide for clients navigating the title and escrow process",
    downloads: [
      { label: "English PDF", href: "https://documents.pct.com/industry-documents/TitleCompany-Buy-Sell-Web.pdf" },
      { label: "Spanish PDF", href: "https://documents.pct.com/industry-documents/Buyers-SellGuide-Spanish.pdf" },
    ],
    image: "/booklet-homebuyers.jpg",
  },
  {
    id: "title-documents",
    title: "Introduction to Title Documents",
    description: "Understanding the documents involved in a real estate transaction",
    downloads: [
      { label: "PDF", href: "https://documents.pct.com/industry-documents/Introduction-TitleDocuments-WebVersion.pdf" },
      { label: "Digital Book", href: "http://flipbooks.pct.com/introduction-to-documents-ftmsb35jv.html" },
    ],
    image: "/booklet-titledocs.jpg",
  },
  {
    id: "prelim-report",
    title: "How to Read a Preliminary Title Report",
    description: "A guide to understanding and interpreting preliminary title reports",
    downloads: [
      { label: "PDF", href: "https://documents.pct.com/industry-documents/pctReadPrelim.pdf" },
      { label: "Digital Book", href: "http://flipbooks.pct.com/pctreadprelim.html" },
    ],
    image: "/booklet-prelim.jpg",
  },
  {
    id: "commercial-guide",
    title: "Commercial Guidebook to Title & Escrow",
    description: "Title and escrow essentials for commercial real estate transactions",
    downloads: [
      { label: "PDF", href: "https://documents.pct.com/industry-documents/commercialguide.pdf" },
      { label: "Digital Book", href: "http://flipbooks.pct.com/pct-commercial-guidebook.html" },
    ],
    image: "/booklet-commercial.jpg",
  },
  {
    id: "first-time-homeowners",
    title: "First Time Homeowners Guidebook",
    description: "Everything first-time buyers need to know about title and escrow",
    downloads: [
      { label: "PDF", href: "https://gallery.mailchimp.com/3f123598483b787fa180fff0f/files/498240dc-af0b-479b-a8ad-f2c3f9cc2d96/FirstTimeHomeBuyers_8.5x11.pdf" },
    ],
    image: "/booklet-firsttime.jpg",
  },
  {
    id: "earthquake-safety",
    title: "Homeowners Guide to Earthquake Safety",
    description: "Important information about earthquake safety and disclosure requirements",
    downloads: [
      { label: "PDF", href: "https://gallery.mailchimp.com/3f123598483b787fa180fff0f/files/f2aa6827-b9b0-4afe-a76c-16b2b030eb5c/PCT_Earthquake.pdf" },
    ],
    image: "/booklet-earthquake.jpg",
  },
]

export { flyers, documentsFlyerHref } from "./flyers"

// Recording fees by county
export const recordingFees = [
  { county: "Alameda", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Alpine", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Amador", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Butte", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Calaveras", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Colusa", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Contra Costa", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Del Norte", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "El Dorado", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Fresno", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Glenn", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Humboldt", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Imperial", baseFee: 14, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Inyo", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Kern", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Kings", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Lake", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Lassen", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Los Angeles", baseFee: 15, fraudFee: 3, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Madera", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Marin", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Mariposa", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Mendocino", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Merced", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Modoc", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Mono", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Monterey", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Napa", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Nevada", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Orange", baseFee: 6, fraudFee: 3, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Placer", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Plumas", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Riverside", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Sacramento", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "San Benito", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "San Bernardino", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "San Diego", baseFee: 15, fraudFee: 3, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "San Francisco", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "San Joaquin", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "San Luis Obispo", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "San Mateo", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Santa Barbara", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Santa Clara", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Santa Cruz", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Shasta", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Sierra", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Siskiyou", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Solano", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Sonoma", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Stanislaus", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Sutter", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Tehama", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Trinity", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Tulare", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Tuolumne", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Ventura", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Yolo", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
  { county: "Yuba", baseFee: 15, fraudFee: 10, additionalPages: 3, nonConforming: 3, transferTax: 1.10 },
]

// City transfer tax data
export const cityTransferTax = [
  // Los Angeles County
  { city: "Culver City", county: "Los Angeles", rate: 4.50, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "Los Angeles", county: "Los Angeles", rate: 4.50, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "Pomona", county: "Los Angeles", rate: 2.20, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "Redondo Beach", county: "Los Angeles", rate: 2.20, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "Santa Monica", county: "Los Angeles", rate: 6.00, per: 1000, notes: "Per $1,000 of sale price" },
  // Alameda County
  { city: "Alameda", county: "Alameda", rate: 12.00, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "Albany", county: "Alameda", rate: 15.00, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "Berkeley", county: "Alameda", rate: 15.00, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "Hayward", county: "Alameda", rate: 8.50, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "Oakland", county: "Alameda", rate: 15.00, per: 1000, notes: "Tiered: up to $25 for $5M+" },
  { city: "Piedmont", county: "Alameda", rate: 13.00, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "San Leandro", county: "Alameda", rate: 6.00, per: 1000, notes: "Per $1,000 of sale price" },
  // San Francisco
  { city: "San Francisco", county: "San Francisco", rate: 5.00, per: 1000, notes: "Tiered: up to 6% for $25M+" },
  // San Mateo
  { city: "San Mateo (City)", county: "San Mateo", rate: 5.00, per: 1000, notes: "Per $1,000 of sale price" },
  // Santa Clara
  { city: "Mountain View", county: "Santa Clara", rate: 3.30, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "Palo Alto", county: "Santa Clara", rate: 3.30, per: 1000, notes: "Per $1,000 of sale price" },
  { city: "San Jose", county: "Santa Clara", rate: 3.30, per: 1000, notes: "Per $1,000 of sale price" },
  // Sacramento
  { city: "Sacramento", county: "Sacramento", rate: 2.75, per: 1000, notes: "Per $1,000 of sale price" },
  // Riverside
  { city: "Riverside", county: "Riverside", rate: 1.10, per: 1000, notes: "County tax only" },
  // Orange
  { city: "Most Cities", county: "Orange", rate: 1.10, per: 1000, notes: "County tax only - no city tax" },
  // San Diego
  { city: "Most Cities", county: "San Diego", rate: 1.10, per: 1000, notes: "County tax only - no city tax" },
]

// Glossary terms
export const glossaryTerms = [
  { term: "Abstract of Title", definition: "A written summary of the history of all recorded documents and proceedings affecting a specific parcel of real property." },
  { term: "Acceleration Clause", definition: "A provision in a loan document that allows the lender to demand full repayment if the borrower defaults on certain terms." },
  { term: "Acknowledgment", definition: "A formal declaration before a notary public that the signer executed a document voluntarily." },
  { term: "Adjustable Rate Mortgage (ARM)", definition: "A mortgage with an interest rate that changes periodically based on market conditions." },
  { term: "Affidavit", definition: "A written statement made under oath before a notary public or other authorized officer." },
  { term: "ALTA Policy", definition: "American Land Title Association policy; a standardized form of title insurance policy used nationwide." },
  { term: "Amortization", definition: "The gradual repayment of a debt through regular installments of principal and interest over time." },
  { term: "Appraisal", definition: "A professional opinion of a property's market value, typically required by lenders before approving a mortgage." },
  { term: "Assessment", definition: "A charge against real property by a public authority for improvements that benefit the property." },
  { term: "Assignment", definition: "The transfer of rights under a contract or mortgage from one party to another." },
  { term: "Assumption", definition: "Taking over another person's mortgage obligation, with or without the lender's approval." },
  { term: "Beneficiary", definition: "The lender under a deed of trust; also, one who benefits from a trust." },
  { term: "Chain of Title", definition: "The chronological history of all conveyances and encumbrances affecting a property from the original grant to the present." },
  { term: "Clear Title", definition: "A title free of liens, defects, or other legal encumbrances that would prevent transfer of ownership." },
  { term: "Closing", definition: "The final step in a real estate transaction where documents are signed, funds are disbursed, and ownership is transferred." },
  { term: "Cloud on Title", definition: "Any claim, lien, or encumbrance that may impair or affect the owner's title to a property." },
  { term: "Community Property", definition: "Property acquired by either spouse during marriage that is owned equally by both spouses under California law." },
  { term: "Conveyance", definition: "The transfer of title to real property from one person to another by means of a written document." },
  { term: "Covenant", definition: "A legally enforceable promise or restriction in a deed relating to the use of property." },
  { term: "Deed", definition: "A written document by which ownership of real property is transferred from one party to another." },
  { term: "Deed of Trust", definition: "A security instrument that transfers legal title to a trustee to hold as security for repayment of a loan." },
  { term: "Documentary Transfer Tax", definition: "A state and/or local tax imposed on the transfer of real property, based on the sale price." },
  { term: "Easement", definition: "A right to use another person's land for a specific purpose, such as access or utilities." },
  { term: "Encroachment", definition: "A structure or improvement that illegally extends onto another person's property." },
  { term: "Encumbrance", definition: "Any claim, lien, or interest that affects or limits the fee simple title to property." },
  { term: "Endorsement", definition: "An amendment or addition to an existing title insurance policy that modifies the terms of coverage." },
  { term: "Equity", definition: "The difference between a property's market value and the total of all liens against it." },
  { term: "Escrow", definition: "A neutral third party that holds funds and documents on behalf of the buyer and seller until all conditions of sale are met." },
  { term: "Fee Simple", definition: "The highest form of property ownership, giving the owner full rights to use, possess, and dispose of the property." },
  { term: "Foreclosure", definition: "The legal process by which a lender forces the sale of a property to recover an unpaid debt." },
  { term: "Grant Deed", definition: "A deed that implies the grantor has not previously conveyed the property and that it is free of encumbrances created by the grantor." },
  { term: "Grantee", definition: "The person to whom real property is conveyed; the buyer." },
  { term: "Grantor", definition: "The person who conveys real property; the seller." },
  { term: "Homestead", definition: "A legal protection that shields a portion of a homeowner's equity from creditors." },
  { term: "Impound Account", definition: "An account held by a lender to pay property taxes and insurance on behalf of the borrower." },
  { term: "Joint Tenancy", definition: "A form of property ownership by two or more persons with equal interests and right of survivorship." },
  { term: "Judgment", definition: "A court order establishing a debt or obligation that may become a lien on real property." },
  { term: "Junior Lien", definition: "A lien that is subordinate to prior liens; in foreclosure, junior liens are typically wiped out." },
  { term: "Legal Description", definition: "A precise description of real property that identifies its exact boundaries and location." },
  { term: "Lien", definition: "A legal claim against property used as security for a debt or obligation." },
  { term: "Lis Pendens", definition: "A recorded notice that litigation affecting a property is pending." },
  { term: "Marketable Title", definition: "A title free of reasonable doubt as to who the owner is, suitable for sale at fair market value." },
  { term: "Mechanic's Lien", definition: "A lien created by law to secure payment for work performed or materials supplied in construction." },
  { term: "Metes and Bounds", definition: "A method of describing land using compass directions and distances." },
  { term: "Mortgage", definition: "A security instrument that pledges property as collateral for repayment of a loan." },
  { term: "Notary Public", definition: "A public officer authorized to witness signatures, administer oaths, and certify documents." },
  { term: "Owner's Policy", definition: "A title insurance policy that protects the property owner against loss from defects in title." },
  { term: "Plat Map", definition: "A map showing the division of land into lots, blocks, and streets, as recorded with the county." },
  { term: "Power of Attorney", definition: "A legal document authorizing one person to act on behalf of another in specified matters." },
  { term: "Preliminary Title Report", definition: "A report showing the current ownership and condition of title before a sale closes." },
  { term: "Principal", definition: "The amount of debt, excluding interest; also, a party to a transaction." },
  { term: "Proration", definition: "The division of ongoing expenses like taxes and insurance between buyer and seller at closing." },
  { term: "Quitclaim Deed", definition: "A deed that transfers whatever interest the grantor may have in the property without warranties." },
  { term: "Recording", definition: "The act of filing documents with the county recorder to provide public notice of the transaction." },
  { term: "Reconveyance", definition: "A document issued when a deed of trust is paid in full, releasing the lien from the property." },
  { term: "RESPA", definition: "Real Estate Settlement Procedures Act; federal law governing closing disclosures and practices." },
  { term: "Right of Survivorship", definition: "The right of surviving joint tenants to automatically inherit a deceased owner's share." },
  { term: "Subordination", definition: "The process of changing the priority of liens on a property." },
  { term: "Survey", definition: "A professional measurement and mapping of property boundaries and improvements." },
  { term: "Tenancy in Common", definition: "A form of property ownership by two or more persons without right of survivorship." },
  { term: "Title", definition: "Legal ownership of real property, including the right to possess, use, and dispose of it." },
  { term: "Title Insurance", definition: "Insurance that protects against financial loss from defects in title or liens against property." },
  { term: "Title Search", definition: "An examination of public records to determine the history and current status of a property's title." },
  { term: "Transfer Tax", definition: "A tax imposed on the transfer of real property, usually based on the sale price." },
  { term: "Trustee", definition: "A person or entity that holds property in trust for the benefit of another." },
  { term: "Trustor", definition: "The borrower under a deed of trust who transfers title to a trustee as security for a loan." },
  { term: "Vesting", definition: "The manner in which ownership of property is held (e.g., joint tenancy, community property)." },
  { term: "Warranty Deed", definition: "A deed that contains covenants guaranteeing clear title and the right to convey." },
  { term: "Zoning", definition: "Government regulations controlling land use and development in specific areas." },
]

// Supplemental tax proration factors
export const supplementalTaxProrationFactors = [
  { month: "January", factor: 0.50 },
  { month: "February", factor: 0.58 },
  { month: "March", factor: 0.67 },
  { month: "April", factor: 0.75 },
  { month: "May", factor: 0.83 },
  { month: "June", factor: 0.92 },
  { month: "July", factor: 0.00 },
  { month: "August", factor: 0.08 },
  { month: "September", factor: 0.17 },
  { month: "October", factor: 0.25 },
  { month: "November", factor: 0.33 },
  { month: "December", factor: 0.42 },
]
