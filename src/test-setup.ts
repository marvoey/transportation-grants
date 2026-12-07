// Unit tests never use real credentials or the network, so give every worker dummy
// values, overriding anything dotenv or the shell provides.
process.env.SIMPLER_GRANTS_API_KEY = 'test-simpler-key';
process.env.LOG_LEVEL = 'error';
