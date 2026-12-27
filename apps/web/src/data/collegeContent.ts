import {
  defaultWebsiteContent,
  type WebsiteCampusFacility,
  type WebsiteEvent,
  type WebsiteLink,
  type WebsiteNotice,
  type WebsitePortalEntry,
  type WebsiteProgramTrack,
  type WebsiteTestimonial,
} from '../../../../modules/shivank-admin/shared/websiteContent';

export type CampusCategory = 'all' | 'campus' | 'academic' | 'labs' | 'life';
export type CampusFacilityItem = WebsiteCampusFacility;
export type NoticeItem = WebsiteNotice;
export type NewsEventItem = WebsiteEvent;
export type ProgramTrack = WebsiteProgramTrack;
export type TestimonialItem = WebsiteTestimonial;
export type PortalEntryItem = WebsitePortalEntry;
export type FooterLinkItem = WebsiteLink;

export const COLLEGE_INFO = defaultWebsiteContent.identity;
export const UTILITY_LINKS = defaultWebsiteContent.header.utilityLinks;
export const MAIN_NAV_ITEMS = defaultWebsiteContent.header.navigation;
export const ANNOUNCEMENT_TICKER = defaultWebsiteContent.header.announcementTicker;
export const HERO_METRICS = defaultWebsiteContent.hero.metrics;
export const NEWS_EVENTS = defaultWebsiteContent.notices.events;
export const NOTICES_CIRCULARS = defaultWebsiteContent.notices.notices;
export const ACADEMIC_TRACKS = defaultWebsiteContent.academics.tracks;
export const CAMPUS_GALLERY = defaultWebsiteContent.campus.facilities;
export const TESTIMONIALS = defaultWebsiteContent.testimonials.entries;
export const ERP_PORTALS = defaultWebsiteContent.portals.entries;
export const FOOTER_QUICK_LINKS = defaultWebsiteContent.footer.quickLinks;
export const FOOTER_USEFUL_LINKS = defaultWebsiteContent.footer.usefulLinks;
