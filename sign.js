const Applesign = require("applesign");

const as = new Applesign({
  identity: "86B425E28B6C3026BC6CF481806F43D7ADCAEC04",
  mobileprovision: '/Users/sunxg/Library/Developer/Xcode/UserData/Provisioning Profiles/30747952-4cf1-4e0a-b327-f40d6b0e93c8.mobileprovision',
  withoutWatchapp: true,
});
as.events.on("warning", (msg) => {
  console.log("WARNING", msg);
})
  .on("message", (msg) => {
    console.log("msg", msg);
  });

as.signAppDirectory('/Users/sunxg/Downloads/prebuilt/WebDriverAgentRunner-Runner.app')
  .then((_) => {
    console.log("ios-deploy -b", as.config.outfile);
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });

  