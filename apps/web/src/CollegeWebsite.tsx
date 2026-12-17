import { useMemo, useState, type FormEvent } from 'react';
import { DialogModal, SwissIcon } from '../../../shared/components/src';
import {
  ACADEMIC_TRACKS,
  ANNOUNCEMENT_TICKER,
  CAMPUS_GALLERY,
  COLLEGE_INFO,
  ERP_PORTALS,
  FOOTER_QUICK_LINKS,
  FOOTER_USEFUL_LINKS,
  HERO_METRICS,
  MAIN_NAV_ITEMS,
  NEWS_EVENTS,
  NOTICES_CIRCULARS,
  TESTIMONIALS,
  UTILITY_LINKS,
  type CampusCategory,
  type CampusFacilityItem,
  type NoticeItem,
} from './data/collegeContent';

interface CollegeWebsiteProps {
  onNavigate: (path: string) => void;
}

const HERO_SLIDES: ReadonlyArray<{
  id: string;
  label: string;
  title: string;
  subtitle: string;
  image: string;
}> = [
  {
    id: 'campus',
    label: '01 / Main Campus',
    title: '23+ Acres of Lush Green Campus',
    subtitle: 'Sector 34, Delhi-Jaipur Expressway, Gurugram',
    image: '/images/campus/slider-1.jpg',
  },
  {
    id: 'library',
    label: '02 / Central Library',
    title: 'Central Library & Digital Reading Hall',
    subtitle: 'Departmental books, reference journals & e-library access',
    image: '/images/campus/library.jpg',
  },
  {
    id: 'classroom',
    label: '03 / Smart Classrooms',
    title: 'ICT-Enabled Lecture & Seminar Halls',
    subtitle: 'Interactive projection & structured academic delivery',
    image: '/images/campus/classroom-2.jpg',
  },
  {
    id: 'sports',
    label: '04 / Sports Arena',
    title: 'Football Turf & Cricket Complex',
    subtitle: 'All-weather outdoor grounds & NSS athletics meets',
    image: '/images/campus/sports-1.jpg',
  },
];

const GALLERY_FILTERS: ReadonlyArray<{ id: CampusCategory; label: string }> = [
  { id: 'all', label: 'All Facilities' },
  { id: 'campus', label: 'Campus & Transport' },
  { id: 'academic', label: 'Library & Classrooms' },
  { id: 'labs', label: 'Science & Computer Labs' },
  { id: 'life', label: 'Hostel, Sports & Canteen' },
];

/**
 * Purpose: Render the public-facing DPG Degree College (Gurugram) institutional website using the Swiss Academic Design System.
 * Inputs: onNavigate callback for client-side navigation to /erp, /student, /parent, /library, and /admin.
 * Outputs: Full responsive institutional website JSX with interactive campus showcase, notice filter, and ERP portal gateway.
 * Side Effects: Triggers onNavigate on ERP portal clicks; manages local UI modal, filter, and slide states.
 */
export default function CollegeWebsite({ onNavigate }: CollegeWebsiteProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [tickerIndex, setTickerIndex] = useState(0);
  const [galleryCategory, setGalleryCategory] = useState<CampusCategory>('all');
  const [noticeQuery, setNoticeQuery] = useState('');
  const [activeFacility, setActiveFacility] = useState<CampusFacilityItem | null>(null);
  const [activeNotice, setActiveNotice] = useState<NoticeItem | null>(null);
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const [inquiryName, setInquiryName] = useState('');
  const [inquiryPhone, setInquiryPhone] = useState('');
  const [inquiryProgram, setInquiryProgram] = useState('UG Degree (B.A. / B.Com. / B.Sc. / BCA / BBA)');
  const [inquirySubmitted, setInquirySubmitted] = useState(false);

  const currentHero = HERO_SLIDES[heroIndex] ?? HERO_SLIDES[0];

  const filteredFacilities = useMemo(() => {
    if (galleryCategory === 'all') return CAMPUS_GALLERY;
    return CAMPUS_GALLERY.filter((item) => item.category === galleryCategory);
  }, [galleryCategory]);

  const filteredNotices = useMemo(() => {
    const query = noticeQuery.trim().toLowerCase();
    if (!query) return NOTICES_CIRCULARS;
    return NOTICES_CIRCULARS.filter(
      (item) =>
        item.title.toLowerCase().includes(query) ||
        item.category.toLowerCase().includes(query) ||
        item.summary.toLowerCase().includes(query),
    );
  }, [noticeQuery]);

  /**
   * Purpose: Advance or rewind the hero campus image showcase safely with wrap-around bounds.
   * Inputs: delta step (+1 for next, -1 for previous).
   * Outputs: None.
   * Side Effects: Updates heroIndex state.
   */
  function stepHeroSlide(delta: number) {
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
   * Purpose: Handle local admission inquiry form submission preview without writing unapproved backend state.
   * Inputs: FormEvent from the admission inquiry modal.
   * Outputs: None.
   * Side Effects: Sets inquirySubmitted confirmation flag.
   */
  function handleInquirySubmit(event: FormEvent) {
    event.preventDefault();
    if (!inquiryName.trim() || !inquiryPhone.trim()) return;
    setInquirySubmitted(true);
  }

  /**
   * Purpose: Reset and open the admission inquiry dialog cleanly.
   * Inputs: None.
   * Outputs: None.
   * Side Effects: Clears previous submission confirmation and opens the modal.
   */
  function openInquiryModal() {
    setInquirySubmitted(false);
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
            <nav className="cw-utility-links" aria-label="Institutional shortcuts">
              {UTILITY_LINKS.map((link) => (
                <a
                  key={link.label}
                  href={link.href}
                  onClick={(e) => {
                    e.preventDefault();
                    handleAnchorJump(link.href);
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
              <span>ERP Login</span>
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
            <button type="button" className="cw-badge-btn cw-badge-alert" onClick={openInquiryModal}>
              <span className="cw-badge-eyebrow">Admissions</span>
              <span className="cw-badge-val tabular-nums">Open 2026-27</span>
            </button>
            <a
              href="#academics"
              className="cw-badge-btn"
              onClick={(e) => {
                e.preventDefault();
                handleAnchorJump('#academics');
              }}
            >
              <span className="cw-badge-eyebrow">Doctoral</span>
              <span className="cw-badge-val tabular-nums">Ph.D 2026-27</span>
            </a>
            <div className="cw-badge-static">
              <span className="cw-badge-eyebrow">Partner Wing</span>
              <span className="cw-badge-val">DPG STM &amp; NIRF Data</span>
            </div>
            <button
              type="button"
              className="btn cw-mobile-toggle"
              onClick={() => setMobileMenuOpen((open) => !open)}
              aria-expanded={mobileMenuOpen}
              aria-label="Toggle site navigation"
            >
              <SwissIcon name={mobileMenuOpen ? 'close' : 'menu'} size={16} />
              <span>Menu</span>
            </button>
          </div>
        </div>

        <div className={`cw-nav-wrap ${mobileMenuOpen ? 'open' : ''}`}>
          <div className="cw-container cw-nav-inner">
            <nav className="cw-main-nav" aria-label="Primary website navigation">
              {MAIN_NAV_ITEMS.map((item) => (
                <a
                  key={item.label}
                  href={item.href}
                  className="cw-nav-link"
                  onClick={(e) => {
                    e.preventDefault();
                    handleAnchorJump(item.href);
                  }}
                >
                  {item.label}
                </a>
              ))}
            </nav>
            <div className="cw-nav-portals">
              <button type="button" className="cw-portal-chip" onClick={() => onNavigate('/student')}>
                Student ERP
              </button>
              <button type="button" className="cw-portal-chip" onClick={() => onNavigate('/parent')}>
                Parent ERP
              </button>
              <button type="button" className="cw-portal-chip" onClick={() => onNavigate('/library')}>
                Library
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Bulletin / Announcement Ticker Strip */}
      <div className="cw-bulletin" role="region" aria-label="Latest college announcements">
        <div className="cw-container cw-bulletin-inner">
          <span className="cw-bulletin-tag">Bulletin</span>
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

      <main id="top">
        {/* Swiss Asymmetric Editorial Hero */}
        <section className="cw-hero">
          <div className="cw-container">
            <div className="cw-hero-grid">
              <div className="cw-hero-copy">
                <div className="eyebrow">NAAC GRADE &apos;A&apos; • UGC 2(F) • AUTONOMOUS INSTITUTION</div>
                <h1 className="cw-hero-title">
                  Academic Excellence &amp; Holistic Development in Gurugram
                </h1>
                <p className="cw-hero-lead">
                  {COLLEGE_INFO.welcomeCopy} Situated along Delhi-Jaipur Expressway, Sector 34, DPG Degree College
                  unites MDU Rohtak-affiliated programmes, modern research laboratories, and integrated CampusOS ERP workflows.
                </p>

                <div className="cw-hero-actions">
                  <button type="button" className="btn btn-primary" onClick={openInquiryModal}>
                    <span>Admission Inquiry 2026-27</span>
                    <SwissIcon name="arrowRight" size={14} />
                  </button>
                  <button type="button" className="btn" onClick={() => onNavigate('/erp')}>
                    <SwissIcon name="gatepass" size={14} />
                    <span>Sign in to CampusOS ERP</span>
                  </button>
                  <a
                    href="#infrastructure"
                    className="btn cw-btn-ghost"
                    onClick={(e) => {
                      e.preventDefault();
                      handleAnchorJump('#infrastructure');
                    }}
                  >
                    <span>Explore Campus</span>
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
        <section id="about" className="cw-section cw-section-surface">
          <div className="cw-container">
            <div className="cw-split-about">
              <div className="cw-about-photo-box">
                <img
                  src="/images/campus/welcome-campus.jpg"
                  alt="DPG Degree College Faculty and Conference Delegation"
                  className="cw-about-img"
                />
                <div className="cw-about-photo-foot">
                  <span>DPG Degree College, Gurugram — Faculty &amp; Academic Leadership</span>
                  <span className="tabular-nums">NAAC &apos;A&apos;</span>
                </div>
              </div>

              <div className="cw-about-body">
                <div className="eyebrow">{COLLEGE_INFO.welcomeEyebrow}</div>
                <h2 className="cw-section-title">{COLLEGE_INFO.welcomeHeading}</h2>
                <p className="cw-body-copy">{COLLEGE_INFO.welcomeCopy}</p>
                <p className="cw-body-copy">
                  Approved by AICTE and NCTE, recognized under Section 2(f) by UGC, and affiliated to Maharshi Dayanand
                  University (MDU), Rohtak, the college delivers disciplined undergraduate, postgraduate, integrated
                  teacher education (ITEP), and doctoral pathways alongside the DPG School of Technology &amp; Management.
                </p>

                <div className="cw-pillar-grid">
                  <div className="cw-pillar">
                    <div className="cw-pillar-kicker">01 / GOVERNANCE</div>
                    <div className="cw-pillar-title">Autonomous &amp; IQAC Driven</div>
                    <p>Academic Calendar, Statutory Committees, Annual Reports &amp; NIRF Data transparency.</p>
                  </div>
                  <div className="cw-pillar">
                    <div className="cw-pillar-kicker">02 / INDUSTRY &amp; SKILLS</div>
                    <div className="cw-pillar-title">Global Language &amp; Market Visits</div>
                    <p>SEBI NISM Trade Fair visits, A1 German/Spanish/French courses &amp; 100+ placement partners.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Notices, Circulars & Latest News (Swiss 7 / 5 Split) */}
        <section id="notices" className="cw-section">
          <div className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow">INFORMATION CORNER • 2025–2026</div>
                <h2 className="cw-section-title">Notices, Circulars &amp; Campus Highlights</h2>
              </div>
              <div className="cw-notice-search">
                <SwissIcon name="search" size={14} />
                <input
                  type="search"
                  className="input"
                  placeholder="Filter notices (fee, PTM, MDU, merit)…"
                  value={noticeQuery}
                  onChange={(e) => setNoticeQuery(e.target.value)}
                  aria-label="Filter notices and circulars"
                />
              </div>
            </div>

            <div className="cw-notices-grid">
              {/* Left: Notices & Circulars */}
              <div className="section-block cw-notices-panel">
                <div className="section-head">
                  <div>
                    <h3 className="section-title">Notices &amp; Circulars</h3>
                    <div className="section-caption">Official announcements, merit lists &amp; examination deadlines</div>
                  </div>
                  <span className="cw-count-tag tabular-nums">{filteredNotices.length} items</span>
                </div>
                <div className="cw-notice-list">
                  {filteredNotices.length === 0 ? (
                    <div className="empty-state">
                      <div className="empty-title">No matching notices</div>
                      <div className="empty-detail">Try clearing the filter or searching for fee, PTM, MDU, or ITEP.</div>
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
                      <h3 className="section-title">Latest News &amp; Events</h3>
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
                  <a
                    href="#academics"
                    className="cw-quick-tile"
                    onClick={(e) => {
                      e.preventDefault();
                      handleAnchorJump('#academics');
                    }}
                  >
                    <SwissIcon name="download" size={18} />
                    <div>
                      <div className="cw-tile-title">Downloads &amp; Brochure</div>
                      <div className="cw-tile-sub">Admission Brochure 2026 &amp; Syllabi</div>
                    </div>
                  </a>
                  <a
                    href="#infrastructure"
                    className="cw-quick-tile"
                    onClick={(e) => {
                      e.preventDefault();
                      handleAnchorJump('#infrastructure');
                    }}
                  >
                    <SwissIcon name="academics" size={18} />
                    <div>
                      <div className="cw-tile-title">Photo Gallery</div>
                      <div className="cw-tile-sub">Campus, Labs, Library &amp; Sports</div>
                    </div>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Academic Programmes & Admissions 2026-27 */}
        <section id="academics" className="cw-section cw-section-surface">
          <div className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow">ACADEMIC PROGRAMMES • ADMISSIONS 2026–27</div>
                <h2 className="cw-section-title">Programmes &amp; Research Pathways</h2>
              </div>
              <button type="button" className="btn btn-primary" onClick={openInquiryModal}>
                <span>Request Admission Counseling</span>
              </button>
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
        <section id="infrastructure" className="cw-section">
          <div id="campus-life" className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow">INFRASTRUCTURE &amp; CAMPUS LIFE</div>
                <h2 className="cw-section-title">Inside DPG Degree College, Sector 34</h2>
              </div>
              <div className="cw-filter-tabs" role="tablist" aria-label="Filter campus facilities">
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
        <section id="erp-portals" className="cw-section cw-section-ink">
          <div className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow cw-eyebrow-light">DIGITAL CAMPUS • CAMPUSOS ERP</div>
                <h2 className="cw-section-title cw-title-light">Unified College ERP Portals</h2>
              </div>
              <button type="button" className="btn btn-primary" onClick={() => onNavigate('/erp')}>
                <SwissIcon name="gatepass" size={14} />
                <span>Unified ERP Sign In</span>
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
        <section id="testimonials" className="cw-section cw-section-surface">
          <div className="cw-container">
            <div className="cw-section-head">
              <div>
                <div className="eyebrow">STUDENT VOICES &amp; PLACEMENTS</div>
                <h2 className="cw-section-title">Student Testimonials</h2>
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
              <h3 className="cw-footer-heading">Contact Us</h3>
              <div className="cw-footer-address">
                <strong>D.P.G. Degree College</strong>
                <span>{COLLEGE_INFO.address}</span>
              </div>
              <dl className="cw-contact-list">
                <div>
                  <dt>Admission Inquiry</dt>
                  <dd className="tabular-nums">
                    <a href={`tel:${COLLEGE_INFO.admissionPhone}`}>{COLLEGE_INFO.admissionPhone}</a>
                  </dd>
                </div>
                <div>
                  <dt>Admin / IGNOU</dt>
                  <dd className="tabular-nums">
                    <a href={`tel:${COLLEGE_INFO.adminIgnouPhone}`}>{COLLEGE_INFO.adminIgnouPhone}</a>
                  </dd>
                </div>
                <div>
                  <dt>General Helpline</dt>
                  <dd className="tabular-nums">
                    <a href={`tel:${COLLEGE_INFO.generalPhone}`}>{COLLEGE_INFO.generalPhone}</a>
                  </dd>
                </div>
              </dl>
            </div>

            {/* Quick Links */}
            <div className="cw-footer-col">
              <h3 className="cw-footer-heading">Quick Links</h3>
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
              <h3 className="cw-footer-heading">Useful Links</h3>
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
            <span>Copyright &copy; 2026 D.P.G. Degree College, Gurugram. All Rights Reserved.</span>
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

      {/* Admission Inquiry Modal */}
      {inquiryOpen && (
        <DialogModal title="Admission Inquiry — Session 2026-27" onClose={() => setInquiryOpen(false)}>
          {inquirySubmitted ? (
            <div className="cw-modal-notice">
              <div className="cw-tag-pill cw-tag-success">Inquiry Recorded (Preview)</div>
              <p className="cw-body-copy">
                Thank you, <strong>{inquiryName}</strong>. For immediate counseling on <strong>{inquiryProgram}</strong>,
                please call the Admissions Desk directly at <strong className="tabular-nums">{COLLEGE_INFO.admissionPhone}</strong>.
              </p>
              <div className="cw-modal-actions">
                <button type="button" className="btn btn-primary" onClick={() => setInquiryOpen(false)}>
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form className="cw-inquiry-form" onSubmit={handleInquirySubmit}>
              <div className="field">
                <label htmlFor="cw-inq-name">Applicant Name</label>
                <input
                  id="cw-inq-name"
                  className="input"
                  value={inquiryName}
                  onChange={(e) => setInquiryName(e.target.value)}
                  placeholder="Enter full name"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="cw-inq-phone">Contact Number</label>
                <input
                  id="cw-inq-phone"
                  className="input"
                  value={inquiryPhone}
                  onChange={(e) => setInquiryPhone(e.target.value)}
                  placeholder="+91-XXXXXXXXXX"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="cw-inq-program">Programme Interest</label>
                <select
                  id="cw-inq-program"
                  className="input"
                  value={inquiryProgram}
                  onChange={(e) => setInquiryProgram(e.target.value)}
                >
                  <option>UG Degree (B.A. / B.Com. / B.Sc. / BCA / BBA)</option>
                  <option>PG Degree Programme</option>
                  <option>Integrated B.Sc. B.Ed. / B.A. B.Ed. (ITEP)</option>
                  <option>Ph.D. Admission 2026-27</option>
                  <option>A1 Language Certification (German / Spanish / French)</option>
                </select>
              </div>
              <div className="cw-modal-actions">
                <button type="submit" className="btn btn-primary">Submit Inquiry</button>
                <button type="button" className="btn" onClick={() => setInquiryOpen(false)}>Cancel</button>
              </div>
            </form>
          )}
        </DialogModal>
      )}
    </div>
  );
}
