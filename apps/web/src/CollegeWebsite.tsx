import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { defaultWebsiteContent, type WebsiteContent } from '../../../modules/shivank-admin/shared/websiteContent';
import { DialogModal, SwissIcon } from '../../../shared/components/src';
import type { CampusCategory, CampusFacilityItem, NoticeItem } from './data/collegeContent';

interface CollegeWebsiteProps {
  onNavigate: (path: string) => void;
}

/**
 * Purpose: Render the public-facing DPG Degree College (Gurugram) institutional website using the Swiss Academic Design System and managed CMS content.
 * Inputs: onNavigate callback for client-side navigation to /erp, /student, /parent, /library, /exam, /finance, and /admin.
 * Outputs: Full responsive institutional website JSX with live CMS content fallback, interactive campus showcase, notice filter, and inquiry submission.
 * Side Effects: Fetches /api/public/website-content on mount; posts admission inquiries to /api/public/admission-inquiries; triggers onNavigate on ERP clicks.
 */
export default function CollegeWebsite({ onNavigate }: CollegeWebsiteProps) {
  const [content, setContent] = useState<WebsiteContent>(defaultWebsiteContent);
  const [inquiryBusy, setInquiryBusy] = useState(false);
  const [inquiryError, setInquiryError] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [tickerIndex, setTickerIndex] = useState(0);
  const [galleryCategory, setGalleryCategory] = useState<CampusCategory>('all');
  const [noticeQuery, setNoticeQuery] = useState('');
  const [activeFacility, setActiveFacility] = useState<CampusFacilityItem | null>(null);
  const [activeNotice, setActiveNotice] = useState<NoticeItem | null>(null);
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const [inquiryModalTab, setInquiryModalTab] = useState<'apply' | 'track'>('apply');
  const [inquiryName, setInquiryName] = useState('');
  const [inquiryPhone, setInquiryPhone] = useState('');
  const [inquiryEmail, setInquiryEmail] = useState('');
  const [inquiryGuardian, setInquiryGuardian] = useState('');
  const [inquiryDob, setInquiryDob] = useState('');
  const [inquiryGender, setInquiryGender] = useState('');
  const [inquiryCategory, setInquiryCategory] = useState('');
  const [inquiryQualification, setInquiryQualification] = useState('');
  const [inquiryBoard, setInquiryBoard] = useState('');
  const [inquiryPercentage, setInquiryPercentage] = useState('');
  const [inquiryPassingYear, setInquiryPassingYear] = useState('');
  const [inquiryCity, setInquiryCity] = useState('');
  const [inquiryMode, setInquiryMode] = useState<'Phone Call' | 'Online Counselling' | 'Campus Visit'>('Phone Call');
  const [inquiryQueryText, setInquiryQueryText] = useState('');
  const [inquiryProgram, setInquiryProgram] = useState(defaultWebsiteContent.inquiry.programOptions[0]);
  const [inquirySubmitted, setInquirySubmitted] = useState(false);
  const [inquiryReferenceCode, setInquiryReferenceCode] = useState('');
  const [trackRef, setTrackRef] = useState('');
  const [trackPhone, setTrackPhone] = useState('');
  const [trackBusy, setTrackBusy] = useState(false);
  const [trackError, setTrackError] = useState('');
  const [trackResult, setTrackResult] = useState<{
    referenceCode: string;
    name: string;
    programme: string;
    preferredMode: string;
    status: string;
    counsellorName: string;
    counsellorResponse: string;
    followUpDate: string;
  } | null>(null);

  const COLLEGE_INFO = content.identity;
  const UTILITY_LINKS = content.header.utilityLinks;
  const MAIN_NAV_ITEMS = content.header.navigation;
  const ANNOUNCEMENT_TICKER = content.header.announcementTicker;
  const HERO_SLIDES = content.hero.slides;
  const HERO_METRICS = content.hero.metrics;
  const NOTICES_CIRCULARS = content.notices.notices as NoticeItem[];
  const NEWS_EVENTS = content.notices.events;
  const ACADEMIC_TRACKS = content.academics.tracks;
  const ADMISSIONS_SECTION = content.admissions ?? defaultWebsiteContent.admissions;
  const CAMPUS_GALLERY = content.campus.facilities as CampusFacilityItem[];
  const GALLERY_FILTERS = content.campus.filters as ReadonlyArray<{ id: CampusCategory; label: string }>;
  const ERP_PORTALS = content.portals.entries;
  const TESTIMONIALS = content.testimonials.entries;
  const FOOTER_QUICK_LINKS = content.footer.quickLinks;
  const FOOTER_USEFUL_LINKS = content.footer.usefulLinks;

  useEffect(() => {
    let active = true;
    fetch('/api/public/website-content')
      .then(async (response) => {
        if (!response.ok) return null;
        const body = (await response.json()) as { data?: WebsiteContent };
        return body.data ?? null;
      })
      .then((loaded) => {
        if (!active || !loaded) return;
        setContent(loaded);
        if (loaded.inquiry?.programOptions?.length) {
          setInquiryProgram((prev) =>
            loaded.inquiry.programOptions.includes(prev) ? prev : loaded.inquiry.programOptions[0],
          );
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  /**
   * Purpose: Compute inline flex order and visibility styles for a CMS-controlled website section.
   * Inputs: Section identifier matching WebsiteContent layout entries.
   * Outputs: React CSSProperties object controlling display and order.
   * Side Effects: None.
   */
  function sectionStyle(id: WebsiteContent['layout'][number]['id']) {
    const item = content.layout.find((entry) => entry.id === id);
    return { display: item?.visible === false ? 'none' : undefined, order: item?.order ?? 1 };
  }

  const currentHero = HERO_SLIDES[heroIndex] ?? HERO_SLIDES[0];

  const filteredFacilities = useMemo(() => {
    if (galleryCategory === 'all') return CAMPUS_GALLERY;
    return CAMPUS_GALLERY.filter((item) => item.category === galleryCategory);
  }, [galleryCategory, CAMPUS_GALLERY]);

  const filteredNotices = useMemo(() => {
    const query = noticeQuery.trim().toLowerCase();
    if (!query) return NOTICES_CIRCULARS;
    return NOTICES_CIRCULARS.filter(
      (item) =>
        item.title.toLowerCase().includes(query) ||
        item.category.toLowerCase().includes(query) ||
        item.summary.toLowerCase().includes(query),
    );
  }, [noticeQuery, NOTICES_CIRCULARS]);

  /**
   * Purpose: Advance or rewind the hero campus image showcase safely with wrap-around bounds.
   * Inputs: delta step (+1 for next, -1 for previous).
   * Outputs: None.
   * Side Effects: Updates heroIndex state.
   */
  function stepHeroSlide(delta: number) {
    if (HERO_SLIDES.length === 0) return;
    setHeroIndex((prev) => (prev + delta + HERO_SLIDES.length) % HERO_SLIDES.length);
  }

  /**
   * Purpose: Scroll smoothly to an in-page anchor section and collapse mobile drawer if open.
   * Inputs: target hash href (e.g., "#infrastructure").
   * Outputs: None.
   * Side Effects: Closes mobile navigation and scrolls target element into view.
   */
  function handleAnchorJump(href: string) {
    setMobileMenuOpen(false);
    if (!href.startsWith('#')) return;
    const target = document.getElementById(href.slice(1));
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  /**
   * Purpose: Submit public admission inquiry form to the CMS inquiry API with validation feedback.
   * Inputs: FormEvent from the admission inquiry modal.
   * Outputs: None.
   * Side Effects: Posts to /api/public/admission-inquiries and updates inquirySubmitted or inquiryError state.
   */
  async function handleInquirySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inquiryName.trim() || !inquiryPhone.trim() || inquiryBusy) return;
    setInquiryBusy(true);
    setInquiryError('');
    try {
      const response = await fetch('/api/public/admission-inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: inquiryName,
          phone: inquiryPhone,
          email: inquiryEmail,
          programme: inquiryProgram,
          fatherOrGuardianName: inquiryGuardian,
          dateOfBirth: inquiryDob,
          gender: inquiryGender,
          category: inquiryCategory,
          lastQualification: inquiryQualification,
          boardOrUniversity: inquiryBoard,
          percentageOrCgpa: inquiryPercentage,
          passingYear: inquiryPassingYear,
          cityState: inquiryCity,
          preferredMode: inquiryMode,
          applicantQuery: inquiryQueryText,
          company: '',
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { data?: { referenceCode?: string }; error?: string };
      if (!response.ok) throw new Error(payload.error || content.copy.inquiryError);
      setInquiryReferenceCode(payload.data?.referenceCode ?? '');
      setTrackRef(payload.data?.referenceCode ?? '');
      setTrackPhone(inquiryPhone);
      setInquirySubmitted(true);
    } catch (error) {
      setInquirySubmitted(false);
      setInquiryError(error instanceof Error ? error.message : content.copy.inquiryError);
    } finally {
      setInquiryBusy(false);
    }
  }

  /**
   * Purpose: Reset and open the admission inquiry dialog cleanly.
   * Inputs: None.
   * Outputs: None.
   * Side Effects: Clears previous submission confirmation/error and opens the modal.
   */
  async function handleTrackInquiry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trackRef.trim() || !trackPhone.trim() || trackBusy) return;
    setTrackBusy(true);
    setTrackError('');
    setTrackResult(null);
    try {
      const params = new URLSearchParams({ referenceCode: trackRef.trim(), phone: trackPhone.trim() });
      const res = await fetch(`/api/public/admission-inquiries/track?${params}`);
      const json = (await res.json().catch(() => ({}))) as { data?: typeof trackResult; error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not find matching inquiry.');
      setTrackResult(json.data ?? null);
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Could not find matching inquiry.');
    } finally {
      setTrackBusy(false);
    }
  }

  function openInquiryModal() {
    if (inquirySubmitted) {
      setInquiryName('');
      setInquiryPhone('');
      setInquiryEmail('');
      setInquiryGuardian('');
      setInquiryDob('');
      setInquiryGender('');
      setInquiryCategory('');
      setInquiryQualification('');
      setInquiryBoard('');
      setInquiryPercentage('');
      setInquiryPassingYear('');
      setInquiryCity('');
      setInquiryMode('Phone Call');
      setInquiryQueryText('');
      setInquiryReferenceCode('');
      setInquiryProgram(content.inquiry.programOptions[0] ?? defaultWebsiteContent.inquiry.programOptions[0]);
    }
    setInquiryModalTab('apply');
    setInquirySubmitted(false);
    setInquiryError('');
    setTrackError('');
    setInquiryOpen(true);
  }

  return (
    <div className="cw-page">
      {/* Top Institutional Utility Strip */}
      <div className="cw-utility-bar">
        <div className="cw-container cw-utility-inner">
          <div className="cw-utility-meta">
            <span className="tabular-nums">{COLLEGE_INFO.generalPhone}</span>
            <span className="cw-divider-dot" aria-hidden="true">/</span>
            <span className="cw-utility-address">{COLLEGE_INFO.address}</span>
          </div>
          <div className="cw-utility-actions">
            <nav className="cw-utility-links" aria-label={content.copy.utilityNavLabel}>
              {UTILITY_LINKS.map((link) => (
                <a
                  key={link.label}
                  href={link.href}
                  onClick={(e) => {
                    if (link.href.startsWith('#')) {
                      e.preventDefault();
                      handleAnchorJump(link.href);
                    }
                  }}
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <button
              type="button"
              className="btn btn-primary cw-erp-btn"
              onClick={() => onNavigate('/erp')}
            >
              <SwissIcon name="gatepass" size={14} />
              <span>{content.copy.erpLoginLabel}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Masthead & Sticky Navigation */}
      <header className="cw-header">
        <div className="cw-container cw-masthead">
          <a
            href="#top"
            className="cw-brand-block"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <img
              src={COLLEGE_INFO.logoSrc}
              alt="DPG Degree College Crest and Title"
              className="cw-logo-img"
            />
            <div className="cw-brand-meta">
              <div className="cw-brand-accreditation">{COLLEGE_INFO.accreditationLine}</div>
              <div className="cw-brand-recognition">{COLLEGE_INFO.recognitionLine}</div>
            </div>
          </a>

          <div className="cw-masthead-badges">
            {content.header.badges.map((badge) =>
              badge.target ? (
                <button
                  key={badge.id}
                  type="button"
                  className={`cw-badge-btn${badge.target === 'inquiry' ? ' cw-badge-alert' : ''}`}
                  onClick={() =>
                    badge.target === 'inquiry'
                      ? openInquiryModal()
                      : handleAnchorJump(badge.target!.startsWith('#') ? badge.target! : '#academics')
                  }
                >
                  <span className="cw-badge-eyebrow">{badge.eyebrow}</span>
                  <span className="cw-badge-val tabular-nums">{badge.value}</span>
                </button>
              ) : (
                <div key={badge.id} className="cw-badge-static">
                  <span className="cw-badge-eyebrow">{badge.eyebrow}</span>
                  <span className="cw-badge-val">{badge.value}</span>
                </div>
              ),
            )}
            <button
              type="button"
              className="btn cw-mobile-toggle"
              onClick={() => setMobileMenuOpen((open) => !open)}
              aria-expanded={mobileMenuOpen}
              aria-label={content.copy.mobileMenuAria}
            >
              <SwissIcon name={mobileMenuOpen ? 'close' : 'menu'} size={16} />
              <span>{content.copy.mobileMenuLabel}</span>
            </button>
          </div>
        </div>

        <div className={`cw-nav-wrap ${mobileMenuOpen ? 'open' : ''}`}>
          <div className="cw-container cw-nav-inner">
            <nav className="cw-main-nav" aria-label={content.copy.mainNavLabel}>
              {MAIN_NAV_ITEMS.map((item) => (
                <a
                  key={item.label}
                  href={item.href}
                  className="cw-nav-link"
                  onClick={(e) => {
                    if (item.href.startsWith('#')) {
                      e.preventDefault();
                      handleAnchorJump(item.href);
                    }
                  }}
                >
                  {item.label}
                </a>
              ))}
            </nav>
            <div className="cw-nav-portals">
              {content.header.portalShortcuts.map((shortcut) => (
                <button
                  key={shortcut.href}
                  type="button"
                  className="cw-portal-chip"
                  onClick={() => onNavigate(shortcut.href)}
                >
                  {shortcut.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Bulletin / Announcement Ticker Strip */}
      <div className="cw-bulletin" role="region" aria-label={content.copy.tickerLabel}>
        <div className="cw-container cw-bulletin-inner">
          <span className="cw-bulletin-tag">{content.copy.tickerBadge}</span>
          <div className="cw-bulletin-items">
            {ANNOUNCEMENT_TICKER.map((item, index) => (
              <button
                key={item}
                type="button"
                className={`cw-bulletin-item ${tickerIndex === index ? 'active' : ''}`}
                onClick={() => {
                  setTickerIndex(index);
                  handleAnchorJump('#notices');
                }}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
      </div>

      <main id="top" style={{ display: 'flex', flexDirection: 'column' }}>
        {/* Swiss Asymmetric Editorial Hero */}
        <section className="cw-hero" style={sectionStyle('hero')}>
          <div className="cw-container">
            <div className="cw-hero-grid">
              <div className="cw-hero-copy">
                <div className="eyebrow">{content.hero.eyebrow}</div>
                <h1 className="cw-hero-title">{content.hero.title}</h1>
                <p className="cw-hero-lead">{content.hero.lead}</p>

                <div className="cw-hero-actions">
                  <button type="button" className="btn btn-primary" onClick={openInquiryModal}>
                    <span>{content.hero.admissionCta}</span>
                    <SwissIcon name="arrowRight" size={14} />
                  </button>
                  <button type="button" className="btn" onClick={() => onNavigate('/erp')}>
                    <SwissIcon name="gatepass" size={14} />
                    <span>{content.hero.erpCta}</span>
                  </button>
                  <a
                    href="#infrastructure"
                    className="btn cw-btn-ghost"
                    onClick={(e) => {
                      e.preventDefault();
                      handleAnchorJump('#infrastructure');
                    }}
                  >
                    <span>{content.hero.exploreCta}</span>
                  </a>
                </div>
              </div>

              {/* Right Column: Official Campus Photo Showcase */}
              <div className="cw-hero-media">
                <div className="cw-media-frame">
                  <img
                    src={currentHero.image}
                    alt={currentHero.title}
                    className="cw-hero-img"
                  />
                  <div className="cw-media-caption">
                    <div>
                      <div className="cw-media-label tabular-nums">{currentHero.label}</div>
                      <div className="cw-media-title">{currentHero.title}</div>
                      <div className="cw-media-sub">{currentHero.subtitle}</div>
                    </div>
                    <div className="cw-media-controls">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => stepHeroSlide(-1)}
                        aria-label="Previous campus image"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => stepHeroSlide(1)}
                        aria-label="Next campus image"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>

                <div className="cw-slide-tabs" role="tablist" aria-label="Campus photo views">
                  {HERO_SLIDES.map((slide, idx) => (
                    <button
                      key={slide.id}
                      type="button"
                      role="tab"
                      aria-selected={heroIndex === idx}
                      className={`cw-slide-tab ${heroIndex === idx ? 'active' : ''}`}
                      onClick={() => setHeroIndex(idx)}
                    >
                      {slide.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Key Metrics Hairline Strip */}
            <section className="stat-strip cw-hero-strip" aria-label="Institutional highlights">
              {HERO_METRICS.map((metric) => (
                <article key={metric.label} className="stat-cell">
                  <div className="stat-label">{metric.label}</div>
                  <div className="stat-value tabular-nums">{metric.value}</div>
                  <div className="stat-note">
                    <span>{metric.note}</span>
                  </div>
                </article>
              ))}
            </section>
          </div>
        </section>

        {/* Welcome & Institutional Identity */}
        <section id="about" className="cw-section cw-section-surface" style={sectionStyle('about')}>
          <div className="cw-container">
            <div className="cw-split-about">
              <div className="cw-about-photo-box">
                <img
                  src={content.about.image}
                  alt={content.copy.aboutImageAlt}
                  className="cw-about-img"
                />
                <div className="cw-about-photo-foot">
                  <span>{COLLEGE_INFO.shortName}, Gurugram — Faculty &amp; Academic Leadership</span>
                  <span className="tabular-nums">NAAC &apos;A&apos;</span>
                </div>
              </div>

              <div className="cw-about-body">
                <div className="eyebrow">{content.about.eyebrow}</div>
                <h2 className="cw-section-title">{content.about.title}</h2>
                <p className="cw-body-copy">{content.about.copy}</p>
                <p className="cw-body-copy">{content.about.details}</p>

                <div className="cw-pillar-grid">
                  {content.about.pillars.map((pillar) => (
                    <div className="cw-pillar" key={pillar.id}>
                      <div className="cw-pillar-kicker">{pillar.kicker}</div>
                      <div className="cw-pillar-title">{pillar.title}</div>
                      <p>{pillar.copy}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Notices, Circulars & Latest News (Swiss 7 / 5 Split) */}
        <section id="notices" className="cw-section" style={sectionStyle('notices')}>
          <div className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow">{content.notices.eyebrow}</div>
                <h2 className="cw-section-title">{content.notices.title}</h2>
              </div>
              <div className="cw-notice-search">
                <SwissIcon name="search" size={14} />
                <input
                  type="search"
                  className="input"
                  placeholder={content.copy.noticeSearchPlaceholder}
                  value={noticeQuery}
                  onChange={(e) => setNoticeQuery(e.target.value)}
                  aria-label={content.copy.noticeSearchLabel}
                />
              </div>
            </div>

            <div className="cw-notices-grid">
              {/* Left: Notices & Circulars */}
              <div className="section-block cw-notices-panel">
                <div className="section-head">
                  <div>
                    <h3 className="section-title">{content.notices.noticesTitle}</h3>
                    <div className="section-caption">Official announcements, merit lists &amp; examination deadlines</div>
                  </div>
                  <span className="cw-count-tag tabular-nums">{filteredNotices.length} items</span>
                </div>
                <div className="cw-notice-list">
                  {filteredNotices.length === 0 ? (
                    <div className="empty-state">
                      <div className="empty-title">{content.copy.noNoticesTitle}</div>
                      <div className="empty-detail">{content.copy.noNoticesCopy}</div>
                    </div>
                  ) : (
                    filteredNotices.map((notice) => (
                      <button
                        key={notice.id}
                        type="button"
                        className="cw-notice-row"
                        onClick={() => setActiveNotice(notice)}
                      >
                        <div className="cw-notice-main">
                          <div className="cw-notice-meta">
                            <span className="cw-tag-pill">{notice.category}</span>
                            <span className="cw-notice-session tabular-nums">{notice.session}</span>
                          </div>
                          <div className="cw-notice-title">{notice.title}</div>
                          <div className="cw-notice-desc">{notice.summary}</div>
                        </div>
                        <span className="cw-notice-arrow" aria-hidden="true">
                          <SwissIcon name="arrowRight" size={15} />
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>

              {/* Right: Latest News & Events + Quick Action Tiles */}
              <div className="cw-news-column">
                <div className="section-block">
                  <div className="section-head">
                    <div>
                      <h3 className="section-title">{content.notices.eventsTitle}</h3>
                      <div className="section-caption">Student activities, NSS drives &amp; national seminars</div>
                    </div>
                  </div>
                  <div className="cw-news-list">
                    {NEWS_EVENTS.map((news) => (
                      <article key={news.id} className="cw-news-item">
                        <div className="cw-news-meta">
                          <span className="cw-news-tag">{news.tag}</span>
                          <span className="tabular-nums">{news.dateLabel}</span>
                        </div>
                        <h4 className="cw-news-title">{news.title}</h4>
                        <p className="cw-news-summary">{news.summary}</p>
                      </article>
                    ))}
                  </div>
                </div>

                {/* Quick Resources Strip replacing old icon tiles */}
                <div className="cw-quick-tiles">
                  {content.notices.quickResources.map((res) => (
                    <a
                      key={res.id}
                      href={res.href}
                      className="cw-quick-tile"
                      onClick={(e) => {
                        if (res.href.startsWith('#')) {
                          e.preventDefault();
                          handleAnchorJump(res.href);
                        }
                      }}
                    >
                      <SwissIcon name={res.icon} size={18} />
                      <div>
                        <div className="cw-tile-title">{res.title}</div>
                        <div className="cw-tile-sub">{res.subtitle}</div>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Admissions Process & Intake Guidelines */}
        <section id="admissions" className="cw-section" style={sectionStyle('admissions')}>
          <div className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow">{ADMISSIONS_SECTION.eyebrow}</div>
                <h2 className="cw-section-title">{ADMISSIONS_SECTION.title}</h2>
              </div>
              <button type="button" className="btn btn-primary" onClick={openInquiryModal}>
                <span>{ADMISSIONS_SECTION.ctaLabel}</span>
                <SwissIcon name="arrowRight" size={14} />
              </button>
            </div>

            <div className="cw-program-grid">
              {ADMISSIONS_SECTION.steps.map((item) => (
                <article key={item.id} className="cw-program-card">
                  <div className="cw-program-top">
                    <span className="cw-program-level">{item.step}</span>
                    <span className="cw-tag-pill cw-tag-accent tabular-nums">{item.timeline}</span>
                  </div>
                  <h3 className="cw-program-title">{item.title}</h3>
                  <p className="cw-program-desc">{item.description}</p>
                  <ul className="cw-program-list">
                    {item.checklist.map((line) => (
                      <li key={line}>
                        <SwissIcon name="check" size={13} />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Academic Programmes & Departments */}
        <section id="academics" className="cw-section cw-section-surface" style={sectionStyle('academics')}>
          <div className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow">{content.academics.eyebrow}</div>
                <h2 className="cw-section-title">{content.academics.title}</h2>
              </div>
              <a
                href="#erp-portals"
                className="btn"
                onClick={(e) => {
                  e.preventDefault();
                  handleAnchorJump('#erp-portals');
                }}
              >
                <span>{content.academics.admissionCta}</span>
              </a>
            </div>

            <div className="cw-program-grid">
              {ACADEMIC_TRACKS.map((track) => (
                <article key={track.id} className="cw-program-card">
                  <div className="cw-program-top">
                    <span className="cw-program-level">{track.level}</span>
                    <span className="cw-tag-pill cw-tag-accent tabular-nums">{track.badge}</span>
                  </div>
                  <h3 className="cw-program-title">{track.title}</h3>
                  <div className="cw-program-aff">{track.affiliation}</div>
                  <p className="cw-program-desc">{track.description}</p>
                  <ul className="cw-program-list">
                    {track.highlights.map((bullet) => (
                      <li key={bullet}>
                        <SwissIcon name="check" size={13} />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Campus & Infrastructure Showcase */}
        <section id="infrastructure" className="cw-section" style={sectionStyle('campus')}>
          <div id="campus-life" className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow">{content.campus.eyebrow}</div>
                <h2 className="cw-section-title">{content.campus.title}</h2>
              </div>
              <div className="cw-filter-tabs" role="tablist" aria-label={content.copy.galleryFilterLabel}>
                {GALLERY_FILTERS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={galleryCategory === tab.id}
                    className={`cw-filter-tab ${galleryCategory === tab.id ? 'active' : ''}`}
                    onClick={() => setGalleryCategory(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="cw-gallery-grid">
              {filteredFacilities.map((facility) => (
                <article key={facility.id} className="cw-facility-card">
                  <button
                    type="button"
                    className="cw-facility-img-btn"
                    onClick={() => setActiveFacility(facility)}
                    aria-label={`Inspect ${facility.title}`}
                  >
                    <img
                      src={facility.image}
                      alt={facility.title}
                      className="cw-facility-img"
                      loading="lazy"
                    />
                  </button>
                  <div className="cw-facility-body">
                    <div className="cw-facility-cat">{facility.categoryLabel}</div>
                    <h3 className="cw-facility-title">{facility.title}</h3>
                    <p className="cw-facility-caption">{facility.caption}</p>
                    <button
                      type="button"
                      className="cw-facility-link"
                      onClick={() => setActiveFacility(facility)}
                    >
                      <span>View facility details</span>
                      <SwissIcon name="arrowRight" size={13} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Integrated CampusOS ERP Gateway */}
        <section id="erp-portals" className="cw-section cw-section-ink" style={sectionStyle('portals')}>
          <div className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow cw-eyebrow-light">{content.portals.eyebrow}</div>
                <h2 className="cw-section-title cw-title-light">{content.portals.title}</h2>
              </div>
              <button type="button" className="btn btn-primary" onClick={() => onNavigate('/erp')}>
                <SwissIcon name="gatepass" size={14} />
                <span>{content.portals.signInCta}</span>
              </button>
            </div>

            <div className="cw-erp-grid">
              {ERP_PORTALS.map((entry) => (
                <article key={entry.id} className="cw-erp-card">
                  <div className="cw-erp-role">{entry.roleLabel}</div>
                  <h3 className="cw-erp-title">{entry.title}</h3>
                  <p className="cw-erp-desc">{entry.description}</p>
                  <button
                    type="button"
                    className="cw-erp-link"
                    onClick={() => onNavigate(entry.href)}
                  >
                    <span>Open {entry.title}</span>
                    <SwissIcon name="arrowRight" size={14} />
                  </button>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Student Testimonials */}
        <section id="testimonials" className="cw-section cw-section-surface" style={sectionStyle('testimonials')}>
          <div className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow">{content.testimonials.eyebrow}</div>
                <h2 className="cw-section-title">{content.testimonials.title}</h2>
              </div>
            </div>

            <div className="cw-testimonial-grid">
              {TESTIMONIALS.map((item) => (
                <blockquote key={item.id} className="cw-quote-card">
                  <div className="cw-quote-header">
                    <div className="cw-quote-avatar" aria-hidden="true">{item.initials}</div>
                    <div>
                      <div className="cw-quote-name">{item.name}</div>
                      <div className="cw-quote-program">{item.program}</div>
                    </div>
                  </div>
                  <p className="cw-quote-text">&ldquo;{item.quote}&rdquo;</p>
                </blockquote>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Institutional Footer */}
      <footer id="contact" className="cw-footer">
        <div className="cw-container">
          <div className="cw-footer-grid">
            {/* Contact Us */}
            <div className="cw-footer-col">
              <h3 className="cw-footer-heading">{content.footer.contactTitle}</h3>
              <div className="cw-footer-address">
                <strong>D.P.G. Degree College</strong>
                <span>{COLLEGE_INFO.address}</span>
              </div>
              <dl className="cw-contact-list">
                <div>
                  <dt>{content.footer.admissionLabel}</dt>
                  <dd className="tabular-nums">
                    <a href={`tel:${COLLEGE_INFO.admissionPhone}`}>{COLLEGE_INFO.admissionPhone}</a>
                  </dd>
                </div>
                <div>
                  <dt>{content.footer.adminLabel}</dt>
                  <dd className="tabular-nums">
                    <a href={`tel:${COLLEGE_INFO.adminIgnouPhone}`}>{COLLEGE_INFO.adminIgnouPhone}</a>
                  </dd>
                </div>
                <div>
                  <dt>{content.footer.generalLabel}</dt>
                  <dd className="tabular-nums">
                    <a href={`tel:${COLLEGE_INFO.generalPhone}`}>{COLLEGE_INFO.generalPhone}</a>
                  </dd>
                </div>
              </dl>
            </div>

            {/* Quick Links */}
            <div className="cw-footer-col">
              <h3 className="cw-footer-heading">{content.footer.quickLinksTitle}</h3>
              <ul className="cw-footer-links">
                {FOOTER_QUICK_LINKS.map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      target={link.external ? '_blank' : undefined}
                      rel={link.external ? 'noreferrer noopener' : undefined}
                      onClick={
                        link.external
                          ? undefined
                          : (e) => {
                              e.preventDefault();
                              handleAnchorJump(link.href);
                            }
                      }
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Useful Links */}
            <div className="cw-footer-col">
              <h3 className="cw-footer-heading">{content.footer.usefulLinksTitle}</h3>
              <ul className="cw-footer-links">
                {FOOTER_USEFUL_LINKS.map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      onClick={(e) => {
                        e.preventDefault();
                        handleAnchorJump(link.href);
                      }}
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Universe Brand & Location Card */}
            <div className="cw-footer-col">
              <div className="cw-universe-box">
                <div className="cw-universe-eyebrow">{COLLEGE_INFO.universeName}</div>
                <div className="cw-universe-title">&ldquo;NAAC Accredited College&rdquo;</div>
                <div className="cw-universe-sub">Affiliated to State University (MDU, Rohtak)</div>
                <div className="cw-map-preview">
                  <div className="cw-map-meta">
                    <strong>Sector 34, Gurugram</strong>
                    <span>70A, Delhi-Jaipur Expy, Haryana 122001</span>
                  </div>
                  <a
                    href={COLLEGE_INFO.mapUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="btn btn-sm btn-primary"
                  >
                    Open in Maps
                  </a>
                </div>
              </div>
            </div>
          </div>

          <div className="cw-footer-bottom">
            <span>{content.footer.copyright}</span>
            <span>Swiss Academic Design System • Integrated with CampusOS ERP</span>
          </div>
        </div>
      </footer>

      {/* Facility Lightbox Modal */}
      {activeFacility && (
        <DialogModal title={activeFacility.title} onClose={() => setActiveFacility(null)}>
          <div className="cw-modal-facility">
            <img
              src={activeFacility.image}
              alt={activeFacility.title}
              className="cw-modal-img"
            />
            <div className="cw-facility-cat">{activeFacility.categoryLabel}</div>
            <p className="cw-body-copy">{activeFacility.caption}</p>
            <ul className="cw-program-list">
              {activeFacility.highlights.map((item) => (
                <li key={item}>
                  <SwissIcon name="check" size={13} />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </DialogModal>
      )}

      {/* Notice Detail Modal */}
      {activeNotice && (
        <DialogModal title={activeNotice.title} onClose={() => setActiveNotice(null)}>
          <div className="cw-modal-notice">
            <div className="cw-notice-meta">
              <span className="cw-tag-pill">{activeNotice.category}</span>
              <span className="cw-notice-session tabular-nums">{activeNotice.session}</span>
            </div>
            <p className="cw-body-copy">{activeNotice.summary}</p>
            <div className="cw-modal-note">
              For official verification, fee schedules, or student account records, sign in to the CampusOS ERP portal or
              contact the college office at {COLLEGE_INFO.adminIgnouPhone}.
            </div>
            <div className="cw-modal-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setActiveNotice(null);
                  onNavigate('/erp');
                }}
              >
                Open ERP Login
              </button>
              <button type="button" className="btn" onClick={() => setActiveNotice(null)}>
                Close
              </button>
            </div>
          </div>
        </DialogModal>
      )}

      {/* Admission Inquiry & Direct Counselling Application Modal */}
      {inquiryOpen && (
        <DialogModal title={content.inquiry.title} onClose={() => setInquiryOpen(false)}>
          <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm ${inquiryModalTab === 'apply' ? 'btn-primary' : ''}`}
              onClick={() => setInquiryModalTab('apply')}
            >
              Apply / Counselling Inquiry
            </button>
            <button
              type="button"
              className={`btn btn-sm ${inquiryModalTab === 'track' ? 'btn-primary' : ''}`}
              onClick={() => setInquiryModalTab('track')}
            >
              Track Counselling Response
            </button>
          </div>

          {inquiryModalTab === 'track' ? (
            <form className="cw-inquiry-form" onSubmit={handleTrackInquiry}>
              {trackError && <div className="login-error" role="alert">{trackError}</div>}
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="cw-trk-ref">Reference ID</label>
                  <input id="cw-trk-ref" className="input" value={trackRef} onChange={(e) => setTrackRef(e.target.value)} placeholder="e.g. ADM-A1B2C3" required />
                </div>
                <div className="field">
                  <label htmlFor="cw-trk-phone">Registered Phone</label>
                  <input id="cw-trk-phone" className="input" value={trackPhone} onChange={(e) => setTrackPhone(e.target.value)} placeholder="+91-XXXXXXXXXX" required />
                </div>
              </div>
              {trackResult && (
                <div className="cw-modal-notice" style={{ marginTop: 10 }}>
                  <div className="cw-tag-pill cw-tag-success">Status: {trackResult.status.toUpperCase()}</div>
                  <p className="cw-body-copy" style={{ marginTop: 8 }}>
                    <strong>{trackResult.name}</strong> ({trackResult.programme}) · Mode: {trackResult.preferredMode}
                  </p>
                  {trackResult.counsellorName && (
                    <p className="cw-body-copy"><strong>Counsellor:</strong> {trackResult.counsellorName}</p>
                  )}
                  {trackResult.followUpDate && (
                    <p className="cw-body-copy"><strong>Follow-up Date:</strong> {trackResult.followUpDate}</p>
                  )}
                  <p className="cw-body-copy">
                    <strong>Counselling Response:</strong>{' '}
                    {trackResult.counsellorResponse || 'Your application is queued with the Counselling Department. They will respond shortly.'}
                  </p>
                </div>
              )}
              <div className="cw-modal-actions">
                <button type="submit" className="btn btn-primary" disabled={trackBusy}>
                  {trackBusy ? 'Checking…' : 'Check Status'}
                </button>
                <button type="button" className="btn" onClick={() => setInquiryOpen(false)}>Close</button>
              </div>
            </form>
          ) : inquirySubmitted ? (
            <div className="cw-modal-notice">
              <div className="cw-tag-pill cw-tag-success">{content.inquiry.successTitle}</div>
              {inquiryReferenceCode && (
                <p className="cw-body-copy" style={{ marginTop: 8 }}>
                  <strong>Application Reference ID:</strong> <span className="tabular-nums">{inquiryReferenceCode}</span> (Save this ID to track Counselling Department response).
                </p>
              )}
              <p className="cw-body-copy">
                {content.inquiry.successPrefix}{' '}
                <strong className="tabular-nums">{COLLEGE_INFO.admissionPhone}</strong>
                {content.inquiry.successSuffix}
              </p>
              <div className="cw-modal-actions">
                <button type="button" className="btn" onClick={() => setInquiryModalTab('track')}>
                  Track Status
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setInquiryOpen(false)}>
                  {content.inquiry.doneLabel}
                </button>
              </div>
            </div>
          ) : (
            <form className="cw-inquiry-form" onSubmit={handleInquirySubmit}>
              {inquiryError && (
                <div className="login-error" role="alert">
                  {inquiryError}
                </div>
              )}
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="cw-inq-name">{content.inquiry.nameLabel}</label>
                  <input id="cw-inq-name" className="input" value={inquiryName} onChange={(e) => setInquiryName(e.target.value)} placeholder={content.inquiry.namePlaceholder} required />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-phone">{content.inquiry.phoneLabel}</label>
                  <input id="cw-inq-phone" className="input" value={inquiryPhone} onChange={(e) => setInquiryPhone(e.target.value)} placeholder={content.inquiry.phonePlaceholder} required />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-email">Email ID (Optional)</label>
                  <input id="cw-inq-email" type="email" className="input" value={inquiryEmail} onChange={(e) => setInquiryEmail(e.target.value)} placeholder="applicant@example.com" />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-guardian">Father / Guardian Name</label>
                  <input id="cw-inq-guardian" className="input" value={inquiryGuardian} onChange={(e) => setInquiryGuardian(e.target.value)} placeholder="Father or guardian name" />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-dob">Date of Birth</label>
                  <input id="cw-inq-dob" type="date" className="input" value={inquiryDob} onChange={(e) => setInquiryDob(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-gender">Gender</label>
                  <select id="cw-inq-gender" className="input" value={inquiryGender} onChange={(e) => setInquiryGender(e.target.value)}>
                    <option value="">Select</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-category">Category</label>
                  <select id="cw-inq-category" className="input" value={inquiryCategory} onChange={(e) => setInquiryCategory(e.target.value)}>
                    <option value="">Select</option>
                    <option value="General">General</option>
                    <option value="OBC">OBC</option>
                    <option value="SC">SC</option>
                    <option value="ST">ST</option>
                    <option value="EWS">EWS</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-program">{content.inquiry.programLabel}</label>
                  <select id="cw-inq-program" className="input" value={inquiryProgram} onChange={(e) => setInquiryProgram(e.target.value)}>
                    {content.inquiry.programOptions.map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-qual">Last Qualification</label>
                  <input id="cw-inq-qual" className="input" value={inquiryQualification} onChange={(e) => setInquiryQualification(e.target.value)} placeholder="e.g. 12th Pass / B.Sc." />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-board">Board / University</label>
                  <input id="cw-inq-board" className="input" value={inquiryBoard} onChange={(e) => setInquiryBoard(e.target.value)} placeholder="e.g. CBSE / HBSE / MDU" />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-pct">Percentage / CGPA</label>
                  <input id="cw-inq-pct" className="input" value={inquiryPercentage} onChange={(e) => setInquiryPercentage(e.target.value)} placeholder="e.g. 84% or 8.6 CGPA" />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-year">Passing Year</label>
                  <input id="cw-inq-year" className="input" value={inquiryPassingYear} onChange={(e) => setInquiryPassingYear(e.target.value)} placeholder="e.g. 2026" />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-city">City / State</label>
                  <input id="cw-inq-city" className="input" value={inquiryCity} onChange={(e) => setInquiryCity(e.target.value)} placeholder="e.g. Gurugram, Haryana" />
                </div>
                <div className="field">
                  <label htmlFor="cw-inq-mode">Preferred Counselling Mode</label>
                  <select id="cw-inq-mode" className="input" value={inquiryMode} onChange={(e) => setInquiryMode(e.target.value as 'Phone Call' | 'Online Counselling' | 'Campus Visit')}>
                    <option value="Phone Call">Phone Call</option>
                    <option value="Online Counselling">Online Counselling</option>
                    <option value="Campus Visit">Campus Visit</option>
                  </select>
                </div>
              </div>
              <div className="field" style={{ marginTop: 10 }}>
                <label htmlFor="cw-inq-query">Message / Questions for Counselling Department</label>
                <textarea
                  id="cw-inq-query"
                  className="input"
                  rows={3}
                  value={inquiryQueryText}
                  onChange={(e) => setInquiryQueryText(e.target.value)}
                  placeholder="Subject combination, scholarship eligibility, hostel, or fee inquiry..."
                  maxLength={600}
                />
              </div>
              <div className="cw-modal-actions">
                <button type="submit" className="btn btn-primary" disabled={inquiryBusy}>
                  {inquiryBusy ? content.copy.inquiryPending : content.inquiry.submitLabel}
                </button>
                <button type="button" className="btn" onClick={() => setInquiryOpen(false)}>
                  {content.inquiry.cancelLabel}
                </button>
              </div>
            </form>
          )}
        </DialogModal>
      )}
    </div>
  );
}
