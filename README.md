# Reachfive Cartridge for Salesforce B2C Commerce

Repository contains the needed cartridges for both SFRA and SGJC based storefronts.

ReachFive is a CIAM (Customer Idendity and Access Management), providing social media and full authentication features. 
With ReachFive, customers can simplify their authentication process and improve their customer identity management. 
Currently, more than 30 social networks authentications are managed by ReachFive but the number of social networks supported is continuously growing.

As described in the ReachFive website (https://purse.eu/en/products/purse-identity), ReachFive provide the following functionalities:
* Single Sign On: sets of API and widget to allow the user to signup, login, manage social account profiles
* Social Login:  allows merchants to integrate OAuth providers registering and login functionalities, manage social account profiles


# The latest version
The latest compatible version of SFRA is 6.3.0
The latest compatible version of SiteGenesis is 18.3 

# Getting Started
For detailed instructions on integration and configuration, please refer to our documentation available at [https://docs.identity.purse.eu/docs/integration/salesforce.html](https://docs.identity.purse.eu/docs/integration/salesforce.html). This documentation provides all the necessary information for integrating and configuring the ReachFive Cartridge for Salesforce B2C Commerce, tailored to your site version, whether it's SFRA or SiteGenesis.

For help, see the [Purse Identity support](https://support.identity.purse.eu/support/home).

# Developer documentation

The [`docs`](docs/README.md) folder explains how to deploy the cartridges to a sandbox, where to configure Purse Identity and Business Manager, where to read the logs, and how to diagnose common errors.

# Git Branching Strategy
- Feature and fix branches are branched off `main` and merged back into `main` through a pull request.
- Each release is a tag on `main` (`20.11.0`, no `v` prefix) with a GitHub Release, made by the release workflows: see [Releasing](docs/releasing.md).
