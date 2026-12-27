require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
require("../src/backup")().then(file => console.log("Backup saved:", file)).catch(error => { console.error(error.message); process.exit(1); });
