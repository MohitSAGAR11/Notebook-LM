/** Placeholder until the auth worker replaces it. Nobody is signed in. */
export const attachUser = (_ctx) => (req, _res, next) => {
  req.user = null;
  req.principals = [];
  next();
};
