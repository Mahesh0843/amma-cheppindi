// Everything, including the pages themselves, comes from the main Worker.
export default {
  fetch: (request, env) => env.APP.fetch(request),
};
