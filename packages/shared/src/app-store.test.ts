import {
  APP_STORE_IDENTITY,
  MOBILE_APPS,
  appStoreUrl,
  playStoreUrl,
} from './app-store';

describe('app store identity', () => {
  it('offers no store link until the listing exists', () => {
    // A Play URL is derivable from the package name from day one, so publishing
    // one before the app is live sends people to a 404 — on the site's download
    // button and in the app's own "you're in the wrong app" recovery. Null is
    // what lets both fall back to telling someone what to search for.
    for (const app of MOBILE_APPS) {
      const id = APP_STORE_IDENTITY[app];
      expect(playStoreUrl(app)).toBe(
        id.playListed ? `https://play.google.com/store/apps/details?id=${id.androidPackage}` : null,
      );
      expect(appStoreUrl(app)).toBe(id.iosAppId ? `https://apps.apple.com/app/id${id.iosAppId}` : null);
    }
  });

  it('never offers the console as a mobile app', () => {
    expect(MOBILE_APPS).not.toContain('admin');
    expect(APP_STORE_IDENTITY.admin.androidPackage).toBe('');
    expect(playStoreUrl('admin')).toBeNull();
    expect(appStoreUrl('admin')).toBeNull();
  });

  it('gives every mobile app a distinct package and scheme', () => {
    // Two apps sharing either would make the wrong-app hop land in the app the
    // user was already refused by.
    const packages = MOBILE_APPS.map((a) => APP_STORE_IDENTITY[a].androidPackage);
    const schemes = MOBILE_APPS.map((a) => APP_STORE_IDENTITY[a].scheme);
    expect(new Set(packages).size).toBe(packages.length);
    expect(new Set(schemes).size).toBe(schemes.length);
    expect(packages.every((p) => p.length > 0)).toBe(true);
  });
});
