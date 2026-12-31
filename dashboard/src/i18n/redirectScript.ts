import { DROP_OAUTH_CODE_SCRIPT } from "@/lib/analytics/scripts";
import { LOCALE_COOKIE, LOCALES } from "./locales";

/**
 * English pages (no prefix) send a visitor to their own language once: the
 * NEXT_LOCALE cookie (set by the language picker) wins, then the browser's
 * languages in order of preference; English or an unsupported language stays.
 * Done in the browser, not the middleware, so every URL keeps one cacheable
 * HTML and crawlers (English) see the English page. Mirrors localeForLanguage().
 *
 * Discord's OAuth code goes first (DROP_OAUTH_CODE_SCRIPT): the redirect copies the
 * address, and the address left behind is the next page's referrer.
 */
export const REDIRECT_SCRIPT = DROP_OAUTH_CODE_SCRIPT + `(function(){try{var L=${JSON.stringify(LOCALES)},c=document.cookie.match(/(?:^|; )${LOCALE_COOKIE}=([^;]+)/),w=c?decodeURIComponent(c[1]):null;if(!w){var n=navigator.languages&&navigator.languages.length?navigator.languages:[navigator.language||""];for(var i=0;i<n.length&&!w;i++){var t=(n[i]||"").toLowerCase(),b=t.split("-")[0];if(b==="en"){w="en";break}if(b==="pt")w="pt-BR";else if(b==="zh"){if(/^zh(-cn|-hans|-sg)?(-|$)/.test(t))w="zh-CN"}else for(var j=0;j<L.length;j++)if(L[j].toLowerCase()===b)w=L[j]}}if(w&&w!=="en"&&L.indexOf(w)>-1){var p=location.pathname;location.replace("/"+w+(p==="/"?"":p)+location.search+location.hash)}}catch(e){}})();`;
