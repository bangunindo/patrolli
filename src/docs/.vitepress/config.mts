/*
 * SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineConfig } from "vitepress";

// https://vitepress.dev/reference/site-config
export default defineConfig({
    // Served at https://patrolli.io/docs/. Baked into every page and bundle at build time.
    base: "/docs/",
    // Links carry no ".html"; nginx.conf maps them back to the files.
    cleanUrls: true,
    title: "Patrolli",
    description: "Modernizing your legacy monitoring system",
    locales: {
        root: {
            label: "English",
            lang: "en",
        },
    },
    themeConfig: {
        // https://vitepress.dev/reference/default-theme-config
        nav: [
            { text: "Home", link: "/" },
            { text: "Docs", link: "/introduction/what-is-patrolli" },
        ],

        sidebar: [
            {
                text: "Operations & Troubleshooting",
                collapsed: false,
                items: [
                    { text: "Inspect a running node", link: "/operations/inspect/" },
                    { text: "Docker and Kubernetes", link: "/operations/inspect/docker-kubernetes" },
                    { text: "Configuration", link: "/operations/inspect/configuration" },
                    { text: "Access and security", link: "/operations/inspect/security" },
                    { text: "CLI reference", link: "/operations/inspect/cli-reference" },
                    { text: "Lookup tables", link: "/operations/inspect/lookup-tables" },
                    { text: "Prefix matching", link: "/operations/inspect/prefix-lookups" },
                    { text: "BGP and BMP", link: "/operations/inspect/bgp" },
                    { text: "Troubleshoot enrichment", link: "/operations/inspect/lookup-troubleshooting" },
                    { text: "DNS", link: "/operations/inspect/dns" },
                    { text: "Inventory and listeners", link: "/operations/inspect/inventory" },
                    { text: "Processor graph", link: "/operations/inspect/processors" },
                    { text: "Runtime health", link: "/operations/inspect/runtime" },
                    { text: "Scripting", link: "/operations/inspect/scripting" },
                ],
            },
            {
                text: "Introduction",
                collapsed: false,
                items: [
                    { text: "What is Patrolli?", link: "/introduction/what-is-patrolli" },
                    {
                        text: "Concepts",
                        link: "/introduction/concepts/",
                        collapsed: true,
                        items: [
                            { text: "Item", link: "/introduction/concepts/item" },
                            { text: "Listener", link: "/introduction/concepts/listener" },
                            { text: "Endpoint", link: "/introduction/concepts/endpoint" },
                            { text: "Host", link: "/introduction/concepts/host" },
                            { text: "Sticky host", link: "/introduction/concepts/sticky-host" },
                            { text: "Processor", link: "/introduction/concepts/processor" },
                            { text: "Sink", link: "/introduction/concepts/sink" },
                        ],
                    },
                    { text: "Architecture", link: "/introduction/architecture" },
                ],
            },
            {
                text: "Getting Started",
                collapsed: false,
                items: [
                    {
                        text: "Deployment Guides",
                        collapsed: true,
                        items: [
                            { text: "Single Node without Backend", link: "/getting-started/deployment/single-node-without-backend" },
                            { text: "Single Node with Backend", link: "/getting-started/deployment/single-node-with-backend" },
                            { text: "Clustering", link: "/getting-started/deployment/clustering" },
                            { text: "Multiple Cluster", link: "/getting-started/deployment/multiple-cluster" },
                            { text: "Authentication", link: "/getting-started/deployment/authentication" },
                            { text: "Rotate Secret Keys", link: "/getting-started/deployment/rotate-secret-keys" },
                        ],
                    },
                    { text: "Creating Your First Pipeline", link: "/getting-started/usage/creating-your-first-pipeline" },
                    { text: "Handling Sensitive Data", link: "/getting-started/usage/handling-sensitive-data" },
                ],
            },
        ],
    },
    srcDir: "./en",
});
