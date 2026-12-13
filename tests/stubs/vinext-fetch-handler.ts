// Build-independent placeholder; entrypoint tests provide the vinext mock.
const vinextFetchHandler = {
  fetch(): never {
    throw new Error("Mock vinext/server/fetch-handler in Worker tests");
  },
};

export default vinextFetchHandler;
