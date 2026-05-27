type NavigatorWithUAData = Navigator & {
  userAgentData?: {
    platform?: string
  }
}

export function isLikelyAppleMobileDevice() {
  if (typeof navigator === 'undefined') {
    return false
  }

  const userAgent = navigator.userAgent.toLowerCase()
  const touchCapable = navigator.maxTouchPoints > 1
  const userAgentDataPlatform = (
    (navigator as NavigatorWithUAData).userAgentData?.platform ?? ''
  ).toLowerCase()
  const isiPhoneLike = /iphone|ipod/.test(userAgent)
  const isiPadLike =
    /ipad/.test(userAgent) ||
    (userAgentDataPlatform === 'ios' && touchCapable) ||
    (/macintosh/.test(userAgent) && touchCapable)

  return isiPhoneLike || isiPadLike
}
