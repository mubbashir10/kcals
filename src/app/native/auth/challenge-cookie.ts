// Ties /native/auth/finish to the /start that began the flow. Without it any
// page could send a signed-in browser to /finish with a challenge of its own
// and have a code minted for whoever is signed in.
export const CHALLENGE_COOKIE = "kcals-native-challenge";
export const CHALLENGE_COOKIE_PATH = "/native/auth";
